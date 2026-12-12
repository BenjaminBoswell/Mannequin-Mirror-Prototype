-- Select your existing database in MySQL before running this statement.
-- One row holds one phone capture; each key in rig_points holds an XYZ triple.
CREATE TABLE IF NOT EXISTS phone_rig_poses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  rig_points JSON NOT NULL,
  pose_info JSON NOT NULL
);
