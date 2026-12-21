# Ghostfolio symbols Yahoo has no data for -> the same fund's listing that Yahoo serves.
YAHOO_SYMBOLS = {
    'IE0001GSQ2O9.SG': 'LWCR.DE',
    'IE000YDZG487.SG': 'HNSC.MI',
    'LU2611732046.SG': 'C001.DE',
}


def yahoo_symbol(symbol):
    return YAHOO_SYMBOLS.get(symbol, symbol)


def parse_crypto_symbol(symbol):
    """Parse '<BASE>-EUR' into (base, 'EUR'), or None if not a supported Bitvavo crypto symbol."""
    cleaned = symbol.strip().upper()
    suffix = '-EUR'
    if cleaned.endswith(suffix) and len(cleaned) > len(suffix):
        base = cleaned[: -len(suffix)]
        if base.isalnum():
            return base, 'EUR'
    return None


def is_crypto_symbol(symbol):
    return parse_crypto_symbol(symbol) is not None


def bitvavo_market(symbol):
    parsed = parse_crypto_symbol(symbol)
    if parsed is None:
        return None
    base, currency = parsed
    return f'{base}-{currency}'