-- Search projection is written together with the accepted source evidence.
ALTER TABLE source_inbox ADD COLUMN source_content text;
ALTER TABLE source_inbox ADD COLUMN source_content_grams text[];
ALTER TABLE source_receipts ADD COLUMN source_content_indexed boolean NOT NULL DEFAULT false;
CREATE INDEX source_inbox_content_grams ON source_inbox USING gin(source_content_grams);
CREATE INDEX source_receipt_unindexed_route ON source_receipts(route_id) WHERE NOT source_content_indexed;
CREATE INDEX source_receipt_route_event ON source_receipts(route_id,event_id);

CREATE FUNCTION source_inbox_search_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_content IS DISTINCT FROM OLD.source_content OR NEW.source_content_grams IS DISTINCT FROM OLD.source_content_grams THEN
    RAISE EXCEPTION 'source content evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER source_inbox_search_immutable BEFORE UPDATE OF source_content,source_content_grams ON source_inbox FOR EACH ROW EXECUTE FUNCTION source_inbox_search_immutable();
