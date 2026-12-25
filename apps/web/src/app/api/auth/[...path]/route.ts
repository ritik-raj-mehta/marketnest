import { NextRequest } from "next/server";
import { proxyToExpress } from "@/lib/proxy";

async function handle(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const safePath = path.map(encodeURIComponent).join("/");
  return proxyToExpress(req, `/api/auth/${safePath}`);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
