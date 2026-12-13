-- Select your existing database in MySQL before running this statement.
-- Keep one complete pose for animation playback and its original capture ID.
CREATE TABLE IF NOT EXISTS phone_rig_poses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  rig_points JSON NOT NULL,
  pose_info JSON NOT NULL
) ENGINE=InnoDB;

-- Each pose has 15 named joints. X, Y and Z are in centimeters.
CREATE TABLE IF NOT EXISTS joint_positions (
  phone_rig_poses_id INT UNSIGNED NOT NULL,
  joint_name VARCHAR(32) NOT NULL,
  x DOUBLE NOT NULL,
  y DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  PRIMARY KEY (phone_rig_poses_id, joint_name),
  FOREIGN KEY (phone_rig_poses_id) REFERENCES phone_rig_poses(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Expand existing captures once. Running setup again only fills missing joints.
INSERT INTO joint_positions (phone_rig_poses_id, joint_name, x, y, z)
SELECT p.id, joint.joint_name,
       JSON_EXTRACT(p.rig_points, CONCAT('$.', joint.joint_name, '.x')),
       JSON_EXTRACT(p.rig_points, CONCAT('$.', joint.joint_name, '.y')),
       JSON_EXTRACT(p.rig_points, CONCAT('$.', joint.joint_name, '.z'))
FROM phone_rig_poses AS p
JOIN JSON_TABLE(JSON_KEYS(p.rig_points), '$[*]'
  COLUMNS (joint_name VARCHAR(32) PATH '$')) AS joint ON TRUE
LEFT JOIN joint_positions AS saved
  ON saved.phone_rig_poses_id = p.id AND saved.joint_name = joint.joint_name
WHERE saved.joint_name IS NULL;
