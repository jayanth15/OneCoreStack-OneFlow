from typing import Optional

from sqlmodel import Field, SQLModel


class TransportOption(SQLModel, table=True):
    """Configurable transport/courier names selectable on dispatches."""

    __tablename__ = "transport_option"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True, index=True)
    is_active: bool = Field(default=True)
    created_by: Optional[str] = None
    created_at: Optional[str] = None
