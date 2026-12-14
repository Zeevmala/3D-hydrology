"""Parameters, the domain, destination codes and the fixed lists used by validation."""

from dataclasses import asdict, dataclass

GRID_CRS = "EPSG:2039"
DELIVERY_CRS = "EPSG:4326"
SCHEMA = 1

DEST_NONE = 0
DEST_MED = 1
DEST_DEAD = 2
DEST_RED = 3
DEST_SINAI = 4
DEST_OTHER = 5
DESTINATIONS: dict[int, str] = {
    DEST_MED: "med",
    DEST_DEAD: "dead",
    DEST_RED: "red",
    DEST_SINAI: "sinai",
    DEST_OTHER: "other",
}

LOOKUP_NO_DATA = -1
LOOKUP_NO_SEGMENT = -2


@dataclass(frozen=True)
class Config:
    """Every tunable of the pipeline. `domain` is (west, south, east, north) in EPSG:4326."""

    domain: tuple[float, float, float, float] = (34.0, 29.3, 36.6, 33.7)
    cell_m: float = 50.0
    stream_km2: float = 1.0
    simplify_m: float = 20.0
    name_tol_m: float = 150.0
    lookup_deg: float = 0.0025
    geo_simplify_m: float = 100.0
    red_max_lat: float = 30.5
    sea_flat_m: float = 0.01
    dead_max_elev_m: float = -380.0
    dead_flat_m: float = 1.0
    dead_low_elev_m: float = -400.0
    dead_low_cover_min: float = 0.7
    water_min_km2: float = 1.0
    lake_min_km2: float = 50.0
    through_min_km: float = 50.0
    tolerances_m: tuple[float, ...] = (100.0, 150.0, 300.0)
    precision_min_km2: float = 10.0
    validation_step_m: float = 25.0
    locality_dedupe_m: float = 1000.0

    def params(self) -> dict[str, object]:
        """The parameters as written to `manifest.json`."""
        return asdict(self)


@dataclass(frozen=True)
class Checkpoint:
    """A place whose destination is not in doubt. Coordinates are EPSG:4326."""

    key: str
    he: str
    en: str
    lng: float
    lat: float
    dest: int
    why: str


# Each point is well inside its town and away from the town's own divide.
CHECKPOINTS: tuple[Checkpoint, ...] = (
    Checkpoint(
        "tel-aviv", "תל אביב", "Tel Aviv", 34.7750, 32.0780, DEST_MED, "Dizengoff Square, coastal plain"
    ),
    Checkpoint("haifa", "חיפה", "Haifa", 34.9890, 32.8050, DEST_MED, "Hadar, north slope of the Carmel"),
    Checkpoint(
        "jerusalem-west",
        "ירושלים (מערב)",
        "West Jerusalem",
        35.1720,
        31.7620,
        DEST_MED,
        "Kiryat HaYovel, on the Sorek side, 4 km west of the divide",
    ),
    Checkpoint(
        "beer-sheva", "באר שבע", "Be'er Sheva", 34.7910, 31.2520, DEST_MED, "city centre, Besor basin"
    ),
    Checkpoint(
        "nazareth",
        "נצרת",
        "Nazareth",
        35.2970,
        32.7020,
        DEST_MED,
        "old city bowl; both ways out reach the Kishon",
    ),
    Checkpoint(
        "jericho", "יריחו", "Jericho", 35.4600, 31.8570, DEST_DEAD, "town centre, Jordan valley floor"
    ),
    Checkpoint("tiberias", "טבריה", "Tiberias", 35.5300, 32.7900, DEST_DEAD, "slope above the Kinneret"),
    Checkpoint("afula", "עפולה", "Afula", 35.3300, 32.6100, DEST_DEAD, "Giv'at HaMoreh quarter, Harod side"),
    Checkpoint(
        "kiryat-shmona",
        "קריית שמונה",
        "Kiryat Shmona",
        35.5700,
        33.2070,
        DEST_DEAD,
        "town centre, Hula valley edge",
    ),
    Checkpoint(
        "arad", "ערד", "Arad", 35.2300, 31.2550, DEST_DEAD, "east side of town, toward the Dead Sea scarp"
    ),
    Checkpoint("eilat", "אילת", "Eilat", 34.9450, 29.5570, DEST_RED, "town centre, above the gulf"),
    Checkpoint(
        "nitzana", "ניצנה", "Nitzana", 34.4300, 30.8800, DEST_SINAI, "Nahal Nitzana, which crosses into Sinai"
    ),
)

# Published by the reference page (SRTM with OSM burning), as fractions of 28,197 km².
REFERENCE_SHARES: dict[int, float] = {DEST_MED: 0.445, DEST_DEAD: 0.464, DEST_SINAI: 0.070, DEST_RED: 0.022}
REFERENCE_AREA_KM2 = 28197.0

# Values of the outlet raster: what a cell is before any flow is routed.
KIND_LAND = 0
KIND_SEA = 1
KIND_DEAD = 2
KIND_OUTSIDE = 3
