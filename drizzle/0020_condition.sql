CREATE TABLE "company_quarters" (
	"cik" integer NOT NULL,
	"quarter" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"sources" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_quarters_cik_quarter_pk" PRIMARY KEY("cik","quarter")
);
--> statement-breakpoint
CREATE TABLE "condition_history" (
	"cik" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"score" integer,
	"rank" integer,
	"group_size" integer,
	"parts" jsonb NOT NULL,
	"filing" jsonb,
	"basis" jsonb NOT NULL,
	CONSTRAINT "condition_history_cik_at_pk" PRIMARY KEY("cik","at")
);
--> statement-breakpoint
ALTER TABLE "company_metrics" ADD COLUMN "sources" jsonb;--> statement-breakpoint
CREATE INDEX "company_quarters_quarter_idx" ON "company_quarters" USING btree ("quarter");