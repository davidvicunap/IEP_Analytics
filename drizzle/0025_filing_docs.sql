CREATE TABLE "filing_docs" (
	"cik" integer NOT NULL,
	"accn" text NOT NULL,
	"form" text NOT NULL,
	"filed" text NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"body" text,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "filing_docs_cik_accn_pk" PRIMARY KEY("cik","accn")
);
