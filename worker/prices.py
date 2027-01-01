from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlencode

from worker.quotes import BITVAVO_API_BASE, default_bitvavo_get
from worker.symbols import bitvavo_market, is_crypto_symbol, yahoo_symbol

BITVAVO_CANDLES_LIMIT = 1440


def refresh_price_history(connection, symbols, start, end, ticker_factory=None, fetcher=None):
    rows = [
        row
        for symbol in symbols
        for row in fetch_price_history(symbol, start, end, ticker_factory=ticker_factory, fetcher=fetcher)
    ]
    with connection.transaction():
        connection.execute('''
            CREATE TABLE IF NOT EXISTS security_prices (
                symbol text NOT NULL,
                observed_on date NOT NULL,
                close numeric NOT NULL CHECK (close > 0 AND close < 'Infinity'::numeric),
                currency text NOT NULL CHECK (currency IN ('EUR', 'USD')),
                source text NOT NULL DEFAULT 'yfinance' CHECK (source IN ('yfinance', 'coingecko', 'bitvavo', 'derived')),
                fetched_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (symbol, observed_on)
            )
        ''')
        connection.execute('''
            ALTER TABLE security_prices
            DROP CONSTRAINT IF EXISTS security_prices_source_check
        ''')
        connection.execute('''
            ALTER TABLE security_prices
            ADD CONSTRAINT security_prices_source_check
            CHECK (source IN ('yfinance', 'coingecko', 'bitvavo', 'derived'))
        ''')
        for row in rows:
            connection.execute(
                '''
                INSERT INTO security_prices (symbol, observed_on, close, currency, source)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (symbol, observed_on) DO UPDATE SET
                    close = EXCLUDED.close,
                    currency = EXCLUDED.currency,
                    source = EXCLUDED.source,
                    fetched_at = now()
                ''',
                (row['symbol'], row['observedOn'], row['close'], row['currency'], row['source']),
            )
    return len(rows)


def fetch_bitvavo_price_history(symbol, start, end, fetcher=None):
    if fetcher is None:
        fetcher = default_bitvavo_get
    market = bitvavo_market(symbol)
    if market is None:
        raise ValueError(f'Unsupported crypto symbol: {symbol}')
    _, currency = market.rsplit('-', 1)

    start_date = date.fromisoformat(start)
    end_date = date.fromisoformat(end)
    start_ms = int(datetime.combine(start_date, time.min, tzinfo=timezone.utc).timestamp() * 1000)
    current_end_ms = int(
        (datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=timezone.utc).timestamp() * 1000) - 1
    )

    by_day = {}
    while current_end_ms >= start_ms:
        query = urlencode({
            'interval': '1d',
            'limit': BITVAVO_CANDLES_LIMIT,
            'start': start_ms,
            'end': current_end_ms,
        })
        url = f'{BITVAVO_API_BASE}/{market}/candles?{query}'
        candles = fetcher(url)
        if not isinstance(candles, list) or not candles:
            break

        oldest_ts = None
        for entry in candles:
            if not isinstance(entry, (list, tuple)) or len(entry) < 5:
                continue
            ts_ms = int(entry[0])
            if oldest_ts is None or ts_ms < oldest_ts:
                oldest_ts = ts_ms
            close = positive_close(entry[4])
            day = datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc).date().isoformat()
            if start <= day <= end:
                by_day[day] = format(close, 'f')

        if len(candles) < BITVAVO_CANDLES_LIMIT or oldest_ts is None or oldest_ts <= start_ms or oldest_ts >= current_end_ms:
            break
        current_end_ms = oldest_ts - 1

    if not by_day:
        raise ValueError('No price history')

    return [
        {
            'symbol': symbol,
            'observedOn': day,
            'close': by_day[day],
            'currency': currency,
            'source': 'bitvavo',
        }
        for day in sorted(by_day)
    ]


def fetch_price_history(symbol, start, end, ticker_factory=None, fetcher=None):
    if not symbol.strip():
        raise ValueError('Security symbol is required')
    if date.fromisoformat(start) > date.fromisoformat(end):
        raise ValueError('Price history start must not be after end')
    if is_crypto_symbol(symbol):
        return fetch_bitvavo_price_history(symbol, start, end, fetcher=fetcher)
    if ticker_factory is None:
        import yfinance

        ticker_factory = yfinance.Ticker
    ticker = ticker_factory(yahoo_symbol(symbol))
    history = ticker.history(
        start=start,
        end=(date.fromisoformat(end) + timedelta(days=1)).isoformat(),
        interval='1d',
        auto_adjust=False,
        actions=False,
        timeout=20,
        raise_errors=True,
    )
    rows = sorted(history.iterrows(), key=lambda item: item[0])
    if not rows:
        raise ValueError('No price history')
    currency = ticker.get_history_metadata().get('currency')
    if currency not in ('EUR', 'USD'):
        raise ValueError('Unsupported quote currency')

    parsed = []
    for timestamp, row in rows:
        try:
            close = positive_close(row['Close'])
        except ValueError:
            # Skip incomplete NaN placeholder rows (common for EU ETFs on weekends)
            continue
        parsed.append({
            'symbol': symbol,
            'observedOn': timestamp.date().isoformat(),
            'close': format(close, 'f'),
            'currency': currency,
            'source': 'yfinance',
        })

    if not parsed:
        raise ValueError('No valid price history')
    return parsed


def positive_close(value):
    try:
        close = Decimal(str(value))
    except InvalidOperation as error:
        raise ValueError('Invalid security price') from error
    if not close.is_finite() or close <= 0:
        raise ValueError('Invalid security price')
    return close