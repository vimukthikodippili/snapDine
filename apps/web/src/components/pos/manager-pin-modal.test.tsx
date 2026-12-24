import { ErrorCode } from "@snapdine/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { ManagerPinModal } from "./manager-pin-modal";

function setup(onSubmit: (pin: string) => Promise<unknown>) {
  const onOpenChange = vi.fn();
  render(<ManagerPinModal open onOpenChange={onOpenChange} description="Approve 30% off" onSubmit={onSubmit} />);
  return { onOpenChange };
}
const key = (k: string) => fireEvent.click(screen.getByRole("button", { name: k }));

describe("manager PIN pad", () => {
  it("approves a 4-digit PIN and closes", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const { onOpenChange } = setup(onSubmit);
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    ["2", "4", "6", "8"].forEach(key);
    expect(screen.getByRole("status")).toHaveAccessibleName("4 digits entered");
    fireEvent.click(approve);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("2468");
  });

  it("submits by itself at 6 digits — exactly once", async () => {
    const onSubmit = vi.fn(async () => undefined);
    setup(onSubmit);
    ["1", "3", "5", "7", "9", "0"].forEach(key);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("135790");
  });

  it("shows a wrong PIN and clears the dots", async () => {
    const onSubmit = vi.fn(async () => {
      throw new ApiError({ status: 403, code: ErrorCode.PIN_INVALID, message: "Wrong PIN — 2 tries left" });
    });
    const { onOpenChange } = setup(onSubmit);
    ["1", "1", "1", "1"].forEach(key);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong PIN — 2 tries left");
    expect(screen.getByRole("status")).toHaveAccessibleName("0 digits entered");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("locks the pad when the API says the account is locked", async () => {
    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    setup(async () => {
      throw new ApiError({
        status: 423,
        code: ErrorCode.PIN_LOCKED,
        message: "Too many wrong PINs",
        details: [{ lockedUntil: until } as never],
      });
    });
    ["1", "2", "3", "4"].forEach(key);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/Approvals are locked on this account/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });
});
