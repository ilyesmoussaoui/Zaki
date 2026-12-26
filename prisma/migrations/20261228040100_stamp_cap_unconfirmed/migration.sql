-- The 10,000 DA cap was read in the bill, and no publication of the finance law 2027 in the
-- Journal officiel was found. Grade A would tell whoever publishes the ruleset that it is law.
UPDATE legal_parameters p
   SET confidence = 'B', legal_reference = 'Projet de LF 2027, art. 37. Publication au JO non vérifiée'
  FROM legal_rulesets r
 WHERE r.id = p.ruleset_id AND r.status = 'DRAFT' AND r.code = 'DZ-2027' AND p.key = 'stamp_maximum';
