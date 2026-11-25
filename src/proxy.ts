import { clerkMiddleware } from "@clerk/nextjs/server";

// Clerk needs its middleware to read the session on each request.
// There is deliberately no path-based protection here (Clerk deprecates
// createRouteMatcher): the dashboard renders nothing useful without a
// session, and every Convex function checks identity and role itself.
export default clerkMiddleware();

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
