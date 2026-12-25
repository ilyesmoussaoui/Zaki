-- État 104 goes with the annual return. The day comes from secondary sources (grade B), and
-- the DGI often extends it, so it is a parameter of the ruleset like every other legal value.
INSERT INTO legal_parameters (id, ruleset_id, key, value_numeric, value_text, legal_reference, confidence)
SELECT uuidv7(), id, 'annual_return_due', NULL, '04-30', 'Art. 151 et 183 ter CIDTA', 'B'
  FROM legal_rulesets
 WHERE status = 'DRAFT' AND code IN ('DZ-2025', 'DZ-2026', 'DZ-2027');
