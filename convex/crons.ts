import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Safety net for webhook deliveries whose action died without reporting.
crons.interval("requeue stuck outbox rows", { minutes: 10 }, internal.notifications.requeueStuck, {});

// Uploaded photos that were never attached to a listing.
crons.interval("delete unattached photo uploads", { minutes: 30 }, internal.photos.cleanupOrphans, {});

export default crons;
