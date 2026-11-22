CREATE TABLE workflow_drawing_reviews (
  user_id text NOT NULL,
  part_id text NOT NULL,
  drawing_id text NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, part_id)
);
