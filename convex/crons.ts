import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Safety net for webhook deliveries whose action died without reporting.
crons.interval("requeue stuck outbox rows", { minutes: 10 }, internal.notifications.requeueStuck, {});

export default crons;
