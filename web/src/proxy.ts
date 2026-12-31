import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";

// sign-in / sign-up / password pages; a signed-in visitor is sent to the app instead
const PUBLIC_PATHS = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  // MISS-0204: the accept page explains itself to a signed-out visitor (the code is in its query,
  // which the ?next= redirect below would drop)
  "/transfers/accept",
];

export function proxy(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value || null;
  const { pathname } = req.nextUrl;
  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );

  if (!token && !isPublic) {
    const url = new URL("/login", req.url);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  // emailed links stay reachable while signed in (the reset signs every session out anyway)
  // MISS-0206: "Add another account" opens the login page without signing anyone out
  // YITP-0674: the same flow can create a new account, so /register?add=1 stays open too
  const addingAccount =
    (pathname === "/login" || pathname === "/register") &&
    req.nextUrl.searchParams.get("add") === "1";
  if (
    token &&
    isPublic &&
    !addingAccount &&
    !/^\/(reset-password|verify-email|transfers\/accept)/.test(pathname)
  ) {
    return NextResponse.redirect(new URL("/", req.url));
  }
  return NextResponse.next();
}

export const config = {
  // everything except Next internals, static files and the API rewrite
  matcher: [
    "/((?!api|auth/session|auth/account|auth/preview|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico|txt)$).*)",
  ],
};
