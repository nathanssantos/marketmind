ALTER TABLE "trade_executions" ADD COLUMN "entry_count" integer;--> statement-breakpoint
ALTER TABLE "trade_executions" ADD COLUMN "first_entry_quantity" numeric(20, 8);--> statement-breakpoint
ALTER TABLE "trade_executions" ADD COLUMN "last_entry_price" numeric(20, 8);--> statement-breakpoint
ALTER TABLE "trade_executions" ADD COLUMN "used_fibonacci_levels" text;