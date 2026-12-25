-- Contributions of a month, and the annual declaration, are due this long after the period.
INSERT INTO legal_parameters (id, ruleset_id, key, value_numeric, value_text, legal_reference, confidence)
SELECT uuidv7(), id, 'social_due_days', 30, NULL, 'Loi 83-14, art. 14 et 21', 'B'
  FROM legal_rulesets
 WHERE status = 'DRAFT'
ON CONFLICT DO NOTHING;
