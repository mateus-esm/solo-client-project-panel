import { describe, expect, it } from "vitest";
import {
  clientViewSessionIsActive,
  portalAuthenticationMode,
  portalSessionCanWrite,
} from "../client-view-access";
import { requireAdmin } from "../adminAuth";
import type { Request, Response } from "express";
import { vi } from "vitest";

describe("admin client-portal view access", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");

  it("requires an authentication cookie and never falls back from an invalid preview cookie", () => {
    expect(portalAuthenticationMode()).toBeNull();
    expect(portalAuthenticationMode("client-token")).toBe("client");
    expect(portalAuthenticationMode("client-token", "preview-token")).toBe("admin_view");
  });

  it("rejects a view-session request when the administrator cookie is missing", async () => {
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      clearCookie: vi.fn(),
    };
    const next = vi.fn();

    await requireAdmin(
      { cookies: {} } as unknown as Request,
      res as unknown as Response,
      next,
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects writes in preview mode while preserving normal customer writes", () => {
    expect(portalSessionCanWrite(true)).toBe(false);
    expect(portalSessionCanWrite(false)).toBe(true);
  });

  it("expires at the earlier preview/admin expiry and ends immediately on exit", () => {
    const future = new Date("2026-12-01T12:15:00.000Z");
    const expired = new Date("2026-12-01T11:59:59.000Z");

    expect(clientViewSessionIsActive(future, future, null, now)).toBe(true);
    expect(clientViewSessionIsActive(expired, future, null, now)).toBe(false);
    expect(clientViewSessionIsActive(future, expired, null, now)).toBe(false);
    expect(clientViewSessionIsActive(future, future, now, now)).toBe(false);
  });
});
