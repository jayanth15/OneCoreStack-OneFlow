from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel


class Dispatch(SQLModel, table=True):
    __tablename__ = "dispatch"

    id: Optional[int] = Field(default=None, primary_key=True)
    dispatch_number: str = Field(unique=True, index=True)   # e.g. DSP-0001

    # Vendor (OEM client) receiving the dispatch
    vendor_id: Optional[int] = Field(default=None)
    vendor_name: Optional[str] = None                       # denormalized

    # Supplier (job work partner)
    supplier_id: Optional[int] = Field(default=None)
    supplier_name: Optional[str] = None                     # denormalized

    # Party type to distinguish vendor vs supplier dispatch
    party_type: str = Field(default="vendor")               # vendor | supplier
    # Free-text customer name manually entered on dispatch create/edit
    customer_name: Optional[str] = None

    # Optional schedule reference
    schedule_id: Optional[int] = Field(default=None)
    schedule_number: Optional[str] = None                     # denormalized

    # Linked customer dispatch request (optional, 1:1 — enforced in code and by
    # unique constraint below; concurrent links are rejected with 409)
    request_id: Optional[int] = Field(default=None, unique=True)
    request_sn_no: Optional[str] = None                       # denormalized

    # Receipt reference for dealer/supplier dispatches
    receipt_id: Optional[int] = Field(default=None)
    receipt_number: Optional[str] = None                      # denormalized immutable snapshot

    # Stock deduction idempotency marker
    inventory_deducted_at: Optional[datetime] = None
    inventory_deducted_by_user_id: Optional[int] = Field(default=None)
    inventory_deducted_by_username: Optional[str] = None

    # Product / goods
    product_name: str = ""
    quantity: float = Field(default=0.0)
    unit_id: Optional[int] = Field(default=None, foreign_key="unit.id")

    # Logistics
    dispatch_date: Optional[str] = None                       # ISO "YYYY-MM-DD"
    vehicle_number: Optional[str] = None
    driver_name: Optional[str] = None
    bill_no: Optional[str] = None
    transport: Optional[str] = None

    notes: Optional[str] = None
    status: str = Field(default="pending")                    # pending | ready | dispatched | delivered | cancelled | deleted
    created_by: Optional[str] = None
    created_at: Optional[str] = None
