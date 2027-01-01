from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP
from worker.prices import refresh_price_history
from worker.quotes import refresh_quotes

MIN_PRICE = Decimal('0.001')
LOOKBACK_DAYS = 7


def ensure_derivatives_schema(connection):
    with connection.transaction():
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS derivatives (
                symbol TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                underlying_symbol TEXT NOT NULL,
                derivative_type TEXT NOT NULL CHECK (derivative_type IN ('KNOCKOUT', 'FACTOR')),
                direction TEXT NOT NULL CHECK (direction IN ('LONG', 'SHORT')),
                strike NUMERIC,
                ratio NUMERIC,
                leverage NUMERIC,
                financing_rate NUMERIC NOT NULL DEFAULT 0,
                reference_date DATE NOT NULL,
                reference_price NUMERIC,
                currency TEXT NOT NULL CHECK (currency IN ('EUR', 'USD')),
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )


def _derivatives_table_exists(connection):
    try:
        row = connection.execute("SELECT to_regclass('derivatives')").fetchone()
        return row is not None and row[0] is not None
    except Exception:
        return False


def load_derivatives(connection):
    if not _derivatives_table_exists(connection):
        return {}
    rows = connection.execute(
        """
        SELECT symbol, name, underlying_symbol, derivative_type, direction,
               strike, ratio, leverage, financing_rate, reference_date,
               reference_price, currency
        FROM derivatives
        ORDER BY symbol
        """
    ).fetchall()
    result = {}
    for row in rows:
        result[row[0]] = {
            'symbol': row[0],
            'name': row[1],
            'underlying_symbol': row[2],
            'derivative_type': row[3],
            'direction': row[4],
            'strike': Decimal(str(row[5])) if row[5] is not None else None,
            'ratio': Decimal(str(row[6])) if row[6] is not None else None,
            'leverage': Decimal(str(row[7])) if row[7] is not None else None,
            'financing_rate': Decimal(str(row[8])) if row[8] is not None else Decimal('0'),
            'reference_date': row[9],
            'reference_price': Decimal(str(row[10])) if row[10] is not None else None,
            'currency': row[11],
        }
    return result


def load_derivative_symbols(connection):
    return set(load_derivatives(connection).keys())


def _earliest_trade_date(connection, symbol, fallback):
    row = connection.execute(
        """
        SELECT min(occurred_at::date)
        FROM transactions
        WHERE symbol = %s AND type IN ('BUY', 'SELL')
        """,
        (symbol,),
    ).fetchone()
    if row and row[0]:
        return min(row[0], fallback)
    return fallback


def _load_underlying_prices(connection, underlying_symbol, start_date, end_date):
    rows = connection.execute(
        """
        SELECT observed_on, close, currency
        FROM security_prices
        WHERE symbol = %s AND observed_on >= %s AND observed_on <= %s
        ORDER BY observed_on ASC
        """,
        (underlying_symbol, start_date, end_date),
    ).fetchall()
    return [
        (row[0], Decimal(str(row[1])), row[2])
        for row in rows
        if row[1] is not None
    ]


def _round_price(value):
    clamped = value if value > MIN_PRICE else MIN_PRICE
    return clamped.quantize(Decimal('0.000001'), rounding=ROUND_HALF_UP)


def _compute_knockout_series(deriv, underlying_bars):
    strike = deriv['strike']
    ratio = deriv['ratio']
    rate = deriv['financing_rate'] / Decimal('100')
    ref_date = deriv['reference_date']
    is_long = deriv['direction'] == 'LONG'
    daily_factor = Decimal('1') + (rate / Decimal('365')) if is_long else Decimal('1') - (rate / Decimal('365'))

    series = []
    for obs_date, close, ccy in underlying_bars:
        delta_days = (obs_date - ref_date).days
        eff_strike = Decimal(str(float(strike) * (float(daily_factor) ** delta_days)))
        raw = (close - eff_strike) * ratio if is_long else (eff_strike - close) * ratio
        series.append((obs_date, _round_price(raw), ccy))
    return series


def _compute_factor_series(deriv, underlying_bars):
    if not underlying_bars:
        return []
    leverage = deriv['leverage']
    rate = deriv['financing_rate'] / Decimal('100')
    ref_date = deriv['reference_date']
    ref_price = deriv['reference_price'] or Decimal('10')
    sign = Decimal('1') if deriv['direction'] == 'LONG' else Decimal('-1')

    anchor_idx = 0
    for idx, (obs_date, _, _) in enumerate(underlying_bars):
        if obs_date <= ref_date:
            anchor_idx = idx
        else:
            break

    prices = [None] * len(underlying_bars)
    prices[anchor_idx] = _round_price(ref_price)

    for i in range(anchor_idx + 1, len(underlying_bars)):
        prev_date, prev_close, _ = underlying_bars[i - 1]
        cur_date, cur_close, _ = underlying_bars[i]
        gap = max((cur_date - prev_date).days, 1)
        ret = (cur_close - prev_close) / prev_close if prev_close > 0 else Decimal('0')
        daily_cost = rate * Decimal(gap) / Decimal('365')
        mult = Decimal('1') + sign * leverage * ret - daily_cost
        prices[i] = _round_price(prices[i - 1] * mult)

    for i in range(anchor_idx - 1, -1, -1):
        cur_date, cur_close, _ = underlying_bars[i]
        next_date, next_close, _ = underlying_bars[i + 1]
        gap = max((next_date - cur_date).days, 1)
        ret = (next_close - cur_close) / cur_close if cur_close > 0 else Decimal('0')
        daily_cost = rate * Decimal(gap) / Decimal('365')
        mult = Decimal('1') + sign * leverage * ret - daily_cost
        if mult <= Decimal('0.05'):
            mult = Decimal('0.05')
        prices[i] = _round_price(prices[i + 1] / mult)

    return [
        (underlying_bars[i][0], prices[i], underlying_bars[i][2])
        for i in range(len(underlying_bars))
    ]


def refresh_derivatives(connection, today, intraday=False):
    derivatives = load_derivatives(connection)
    if not derivatives:
        return 0, 0, []

    quote_count = 0
    price_count = 0
    failures = []

    for symbol, deriv in derivatives.items():
        try:
            underlying = deriv['underlying_symbol']
            earliest = _earliest_trade_date(connection, symbol, deriv['reference_date'])
            start_date = earliest - timedelta(days=LOOKBACK_DAYS)
            fetch_start = (today - timedelta(days=LOOKBACK_DAYS)) if intraday else start_date

            try:
                refresh_price_history(connection, [underlying], fetch_start.isoformat(), today.isoformat())
                if not intraday:
                    refresh_quotes(connection, [underlying])
            except Exception:
                pass

            bars = _load_underlying_prices(connection, underlying, start_date, today)
            if not bars:
                failures.append(f'{symbol} (no price history for underlying {underlying})')
                continue

            if deriv['derivative_type'] == 'KNOCKOUT':
                series = _compute_knockout_series(deriv, bars)
            else:
                series = _compute_factor_series(deriv, bars)

            if not series:
                continue

            with connection.transaction():
                for obs_date, price, ccy in series:
                    connection.execute(
                        """
                        INSERT INTO security_prices (symbol, observed_on, close, currency, source)
                        VALUES (%s, %s, %s, %s, 'derived')
                        ON CONFLICT (symbol, observed_on) DO UPDATE SET
                            close = EXCLUDED.close,
                            currency = EXCLUDED.currency,
                            source = EXCLUDED.source,
                            fetched_at = now()
                        """,
                        (symbol, obs_date, price, ccy),
                    )
                    price_count += 1

                last_date, last_price, last_ccy = series[-1]
                connection.execute(
                    """
                    INSERT INTO security_quotes (symbol, observed_on, price, currency, source)
                    VALUES (%s, %s, %s, %s, 'derived')
                    ON CONFLICT (symbol) DO UPDATE SET
                        observed_on = EXCLUDED.observed_on,
                        price = EXCLUDED.price,
                        currency = EXCLUDED.currency,
                        source = EXCLUDED.source,
                        fetched_at = now()
                    """,
                    (symbol, last_date, last_price, last_ccy),
                )
                quote_count += 1

                connection.execute(
                    """
                    INSERT INTO security_names (symbol, name)
                    VALUES (%s, %s)
                    ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name
                    """,
                    (symbol, deriv['name']),
                )
        except Exception as error:
            failures.append(f'{symbol} ({error})')

    return quote_count, price_count, failures