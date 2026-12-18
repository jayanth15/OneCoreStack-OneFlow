"""Default and user-added transport/courier options for dispatches."""

from sqlalchemy import func
from sqlmodel import Session, select

from app.core.timezone import now
from app.models.transport_option import TransportOption

# Seeded from the handwritten transport list (Dec 2026). A few handwritten
# spellings were ambiguous; staff can add the correct names manually in the
# dispatch form.
DEFAULT_TRANSPORT_OPTIONS: tuple[str, ...] = (
    "AKE",
    "NSS",
    "VRL",
    "Pathindia",
    "A1 Transport",
    "Navata Transport",
    "Jasmine",
    "Nava Mata Transport",
    "Spartan Transport",
    "TCI",
    "SRMP",
    "Kerala Road Service",
    "Ekadantha Transport",
    "Professional Courier",
    "DTDC Courier",
    "Speed Post Courier",
    "Delhivery Courier",
)


def find_transport_option(session: Session, name: str) -> TransportOption | None:
    normalized = name.strip().lower()
    if not normalized:
        return None
    return session.exec(
        select(TransportOption).where(func.lower(TransportOption.name) == normalized)
    ).first()


def ensure_default_transport_options(session: Session) -> None:
    """Populate the default list once when the table is empty."""
    existing = session.exec(select(func.count()).select_from(TransportOption)).one()
    if existing:
        return
    created_at = now().isoformat()
    for name in DEFAULT_TRANSPORT_OPTIONS:
        session.add(
            TransportOption(
                name=name,
                is_active=True,
                created_by="system",
                created_at=created_at,
            )
        )
    session.commit()


def create_transport_option(session: Session, name: str, created_by: str | None) -> tuple[TransportOption, bool]:
    """Return (option, created). Matching names are case-insensitive and reused."""
    cleaned = name.strip()
    existing = find_transport_option(session, cleaned)
    if existing:
        if not existing.is_active:
            existing.is_active = True
            session.add(existing)
            session.commit()
            session.refresh(existing)
        return existing, False
    option = TransportOption(
        name=cleaned,
        is_active=True,
        created_by=created_by,
        created_at=now().isoformat(),
    )
    session.add(option)
    session.commit()
    session.refresh(option)
    return option, True
