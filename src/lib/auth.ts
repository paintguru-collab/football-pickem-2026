import { NextRequest } from "next/server";

export function verifyAdmin(req: NextRequest): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  const provided = req.headers.get("x-admin-password") || "";
  return provided === expected;
}

export function verifyCronOrAdmin(req: NextRequest): boolean {
  if (verifyAdmin(req)) return true;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const authHeader = req.headers.get("authorization") || "";
  return authHeader === `Bearer ${secret}`;
}
