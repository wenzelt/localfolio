import argparse
import json
import os
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from worker.symbols import bitvavo_market, is_crypto_symbol, yahoo_symbol

BITVAVO_API_BASE = 'https://api.bitvavo.com/v2'


def main(argv=None):
    import psycopg

    parser = argparse.ArgumentParser(description='Cache latest available security daily closes')
    parser.add_argument('symbols', nargs='+', help='Security symbols to refresh')
    args = parser.parse_args(argv)
    with psycopg.connect(os.environ['DATABASE_URL']) as connection:
        count = refresh_quotes(connection, args.symbols)
    print(f'Processed {count} security quotes')


def refresh_quotes(connection, symbols, ticker_factory=None, fetcher=None):
    quotes = [fetch_quote(symbol, ticker_factory=ticker_factory, fetcher=fetcher) for symbol in symbols]
    with connection.transaction():
        connection.execute('''
            CREATE TABLE IF NOT EXISTS security_quotes (
                symbol text PRIMARY KEY,
                observed_on date NOT NULL,
                price numeric NOT NULL CHECK (price > 0 AND price < 'Infinity'::numeric),
                currency text NOT NULL CHECK (currency IN ('EUR', 'USD')),
                source text NOT NULL DEFAULT 'yfinance' CHECK (source IN ('yfinance', 'coingecko', 'bitvavo', 'derived')),
                fetched_at timestamptz NOT NULL DEFAULT now()
            )
        ''')
        connection.execute('''
            ALTER TABLE security_quotes
            DROP CONSTRAINT IF EXISTS security_quotes_source_check
        ''')
        connection.execute('''
            ALTER TABLE security_quotes
            ADD CONSTRAINT security_quotes_source_check
            CHECK (source IN ('yfinance', 'coingecko', 'bitvavo', 'derived'))
        ''')
        for quote in quotes:
            connection.execute(
                '''
                INSERT INTO security_quotes (symbol, observed_on, price, currency, source)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (symbol) DO UPDATE SET
                    observed_on = EXCLUDED.observed_on,
                    price = EXCLUDED.price,
                    currency = EXCLUDED.currency,
                    source = EXCLUDED.source,
                    fetched_at = now()
                WHERE EXCLUDED.observed_on >= security_quotes.observed_on
                ''',
                (quote['symbol'], quote['observedOn'], quote['price'], quote['currency'], quote['source']),
            )
    return len(quotes)


def default_bitvavo_get(url):
    headers = {
        'Accept': 'application/json',
        'User-Agent': 'localfolio-worker/1.0',
    }
    request = Request(url, headers=headers)
    with urlopen(request, timeout=20) as response:
        return json.loads(response.read().decode('utf-8'))


def fetch_bitvavo_quote(symbol, fetcher=None):
    if fetcher is None:
        fetcher = default_bitvavo_get
    market = bitvavo_market(symbol)
    if market is None:
        raise ValueError(f'Unsupported crypto symbol: {symbol}')
    _, currency = market.rsplit('-', 1)
    query = urlencode({'market': market})
    payload = fetcher(f'{BITVAVO_API_BASE}/ticker/price?{query}')

    raw_price = None
    if isinstance(payload, dict):
        raw_price = payload.get('price')
    elif isinstance(payload, list):
        for entry in payload:
            if isinstance(entry, dict) and entry.get('market') == market:
                raw_price = entry.get('price')
                break

    try:
        price = Decimal(str(raw_price))
    except (InvalidOperation, TypeError) as error:
        raise ValueError('Invalid crypto price') from error
    if not price.is_finite() or price <= 0:
        raise ValueError('Invalid crypto price')

    observed_on = datetime.now(timezone.utc).date().isoformat()
    return {
        'symbol': symbol,
        'observedOn': observed_on,
        'price': format(price, 'f'),
        'currency': currency,
        'source': 'bitvavo',
    }


def fetch_quote(symbol, ticker_factory=None, fetcher=None):
    if not symbol.strip():
        raise ValueError('Security symbol is required')
    if is_crypto_symbol(symbol):
        return fetch_bitvavo_quote(symbol, fetcher=fetcher)
    if ticker_factory is None:
        import yfinance

        ticker_factory = yfinance.Ticker
    ticker = ticker_factory(yahoo_symbol(symbol))
    history = ticker.history(
        period='5d',
        interval='1d',
        auto_adjust=False,
        actions=False,
        timeout=20,
        raise_errors=True,
    )
    rows = list(history.iterrows())
    if not rows:
        raise ValueError('No security quote')
    currency = ticker.get_history_metadata().get('currency')
    if currency not in ('EUR', 'USD'):
        raise ValueError('Unsupported quote currency')
    timestamp, row = max(rows, key=lambda item: item[0])
    try:
        price = Decimal(str(row['Close']))
    except InvalidOperation as error:
        raise ValueError('Invalid security price') from error
    if not price.is_finite() or price <= 0:
        raise ValueError('Invalid security price')
    return {
        'symbol': symbol,
        'observedOn': timestamp.date().isoformat(),
        'price': format(price, 'f'),
        'currency': currency,
        'source': 'yfinance',
    }


if __name__ == '__main__':
    main()