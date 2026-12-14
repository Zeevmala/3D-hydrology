"""Localities: kinds, names, the domain and duplicates."""

from hydro3d.localities import LocalityRow, clean_localities

DOMAIN = (34.0, 29.3, 36.6, 33.7)


def test_localities_are_filtered_named_and_deduplicated() -> None:
    rows = [
        LocalityRow("חיפה", "חיפה", "Haifa", 34.99, 32.80, "city"),
        LocalityRow("חיפה", "חיפה", "Haifa", 34.991, 32.801, "town"),
        LocalityRow("נווה שלום", "נווה שלום", None, 34.98, 31.82, "village"),
        LocalityRow("נווה שלום", "נווה שלום", None, 35.20, 32.90, "village"),
        LocalityRow("بيت لحم", None, "Bethlehem", 35.20, 31.70, "town"),
        LocalityRow("אילת", None, None, 34.95, 29.56, "city"),
        LocalityRow("حي", None, None, 35.0, 31.0, "village"),
        LocalityRow("חווה", "חווה", "Farm", 35.0, 31.0, "hamlet"),
        LocalityRow("Cairo", "קהיר", "Cairo", 31.24, 30.04, "city"),
        LocalityRow("NaN", "נאן", "NaN", float("nan"), 31.0, "town"),
        LocalityRow("באר שבע", "באר שבע", "Be’er-Sheva", 34.7925, 31.2457, "city"),
        LocalityRow("באר-שבע", "באר-שבע", "Be'er Sheva", 34.7913, 31.2509, "city"),
    ]
    out = clean_localities(rows, DOMAIN, 1000.0)
    assert out == [
        {"he": "אילת", "en": None, "lng": 34.95, "lat": 29.56, "kind": "city"},
        {"he": "באר שבע", "en": "Be’er-Sheva", "lng": 34.7925, "lat": 31.2457, "kind": "city"},
        {"he": "חיפה", "en": "Haifa", "lng": 34.99, "lat": 32.8, "kind": "city"},
        {"he": None, "en": "Bethlehem", "lng": 35.2, "lat": 31.7, "kind": "town"},
        {"he": "נווה שלום", "en": None, "lng": 34.98, "lat": 31.82, "kind": "village"},
        {"he": "נווה שלום", "en": None, "lng": 35.2, "lat": 32.9, "kind": "village"},
    ]
    assert clean_localities([], DOMAIN, 1000.0) == []
