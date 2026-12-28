ALTER TABLE "symbol_trailing_stop_overrides" ADD COLUMN "trailing_activation_price_long" numeric(20, 8);--> statement-breakpoint
ALTER TABLE "symbol_trailing_stop_overrides" ADD COLUMN "trailing_activation_price_short" numeric(20, 8);--> statement-breakpoint
ALTER TABLE "symbol_trailing_stop_overrides" ADD COLUMN "trailing_activation_set_at_long" timestamp;--> statement-breakpoint
ALTER TABLE "symbol_trailing_stop_overrides" ADD COLUMN "trailing_activation_set_at_short" timestamp;