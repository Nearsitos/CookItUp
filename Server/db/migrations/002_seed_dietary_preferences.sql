INSERT INTO dietary_preferences (id, label, kind) VALUES
  ('vegetarian', 'Vegetarian', 'diet'),
  ('vegan', 'Vegan', 'diet'),
  ('pescatarian', 'Pescatarian', 'diet'),
  ('gluten-free', 'Gluten-free', 'diet'),
  ('dairy-free', 'Dairy-free', 'diet'),
  ('peanuts', 'Peanuts', 'allergy'),
  ('tree-nuts', 'Tree nuts', 'allergy'),
  ('dairy', 'Dairy', 'allergy'),
  ('eggs', 'Eggs', 'allergy'),
  ('gluten', 'Gluten / wheat', 'allergy'),
  ('soy', 'Soy', 'allergy'),
  ('fish', 'Fish', 'allergy'),
  ('shellfish', 'Shellfish', 'allergy'),
  ('sesame', 'Sesame', 'allergy')
ON DUPLICATE KEY UPDATE
  label = VALUES(label),
  kind = VALUES(kind);
