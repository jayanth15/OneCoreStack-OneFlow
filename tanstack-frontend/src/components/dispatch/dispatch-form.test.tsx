// @vitest-environment jsdom
import { useState } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BLANK_FORM, DispatchForm, statusOptions } from "./dispatch-form"
import type { DispatchFormState } from "./dispatch-form"

afterEach(cleanup)

describe("dispatch form helpers", () => {
  it("defaults bill_no, transport, and customer_name fields", () => {
    const form = BLANK_FORM()
    expect(form.bill_no).toBe("")
    expect(form.transport).toBe("")
    expect(form.customer_name).toBe("")
  })

  it("only exposes the cancelled transition to admins", () => {
    const nonAdmin = statusOptions("pending", undefined, false)
    expect(nonAdmin.map((o) => o.value)).not.toContain("cancelled")
    expect(nonAdmin.map((o) => o.value)).toEqual(
      expect.arrayContaining(["ready", "dispatched", "delivered"]),
    )

    const admin = statusOptions("pending", undefined, true)
    expect(admin.map((o) => o.value)).toContain("cancelled")

    const alreadyCancelled = statusOptions("cancelled", {
      id: 1,
      dispatch_number: "DSP-1",
      party_type: "vendor",
      vendor_name: null,
      supplier_name: null,
      customer_name: null,
      schedule_id: null,
      schedule_number: null,
      receipt_id: null,
      receipt_number: null,
      product_name: "",
      quantity: 0,
      unit: null,
      dispatch_date: null,
      vehicle_number: null,
      driver_name: null,
      bill_no: null,
      transport: null,
      notes: null,
      status: "cancelled",
      created_by: null,
      created_at: null,
      items: [],
    }, false)
    expect(alreadyCancelled).toHaveLength(1)
    expect(alreadyCancelled[0]).toMatchObject({ value: "cancelled", disabled: true })
  })

  it("lets users pick a transport or add one manually", async () => {
    const onChange = vi.fn()
    const onAddTransport = vi.fn(async (name: string) => name)
    render(
      <DispatchForm
        form={BLANK_FORM()}
        vendors={[]}
        transportOptions={["VRL", "TCI"]}
        onAddTransport={onAddTransport}
        saving={false}
        error={null}
        onChange={onChange}
        onSubmit={() => {}}
        isCreate
        isAdmin={false}
      />,
    )

    const select = screen.getByLabelText<HTMLSelectElement>("Transport")
    expect(Array.from(select.options).map((o) => o.value)).toEqual(
      expect.arrayContaining(["", "VRL", "TCI"]),
    )
    fireEvent.change(select, { target: { value: "TCI" } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ transport: "TCI" }))

    fireEvent.click(screen.getByRole("button", { name: "+ Add new" }))
    fireEvent.change(screen.getByPlaceholderText("Transport name"), {
      target: { value: "Blue Dart" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Add" }))

    await waitFor(() => expect(onAddTransport).toHaveBeenCalledWith("Blue Dart"))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ transport: "Blue Dart" }))
  })

  it("accepts a manually entered customer name", () => {
    const onChange = vi.fn()
    function Harness() {
      const [form, setForm] = useState<DispatchFormState>(BLANK_FORM())
      return (
        <DispatchForm
          form={form}
          vendors={[]}
          transportOptions={[]}
          saving={false}
          error={null}
          onChange={(next) => {
            const resolved = typeof next === "function" ? next(form) : next
            setForm(resolved)
            onChange(resolved)
          }}
          onSubmit={() => {}}
          isCreate
          isAdmin={false}
        />
      )
    }
    render(<Harness />)

    fireEvent.change(screen.getByLabelText("Customer Name"), {
      target: { value: "Bright Traders" },
    })
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ customer_name: "Bright Traders" }),
    )
  })
})
