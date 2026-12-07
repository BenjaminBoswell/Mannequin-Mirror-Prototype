-- First select an existing database, or create one and select it:
-- CREATE DATABASE mannequin_mirror;
-- USE mannequin_mirror;

CREATE TABLE IF NOT EXISTS poses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  source ENUM('device', 'demo', 'manual') NOT NULL,
  label VARCHAR(100) NOT NULL
);

-- This also upgrades a database created by the earlier prototype. It retains
-- all existing rows and gives us a way to label hand-edited poses honestly.
ALTER TABLE poses MODIFY COLUMN source ENUM('device', 'demo', 'manual') NOT NULL;

CREATE TABLE IF NOT EXISTS sensor_readings (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  poses_id INT UNSIGNED NOT NULL,
  name ENUM('upper_arm', 'forearm') NOT NULL,
  pitch DOUBLE NOT NULL,
  roll DOUBLE NOT NULL,
  UNIQUE KEY one_reading_per_sensor (poses_id, name),
  CONSTRAINT readings_pose_fk FOREIGN KEY (poses_id)
    REFERENCES poses (id) ON DELETE CASCADE
);

-- A joint's coordinates are stored together in the same pose. Coordinates
-- are numbers in the editor's shared coordinate system, not sensor angles.
CREATE TABLE IF NOT EXISTS joint_positions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  poses_id INT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  x DOUBLE NOT NULL,
  y DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  UNIQUE KEY one_position_per_joint (poses_id, name),
  CONSTRAINT positions_pose_fk FOREIGN KEY (poses_id)
    REFERENCES poses (id) ON DELETE CASCADE
);

-- Named animations contain an ordered sequence of frames. These tables are
-- separate from the older tilt readings, which remain available unchanged.
CREATE TABLE IF NOT EXISTS animations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  fps SMALLINT UNSIGNED NOT NULL
);

CREATE TABLE IF NOT EXISTS animation_frames (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  animations_id INT UNSIGNED NOT NULL,
  frame_number INT UNSIGNED NOT NULL,
  source ENUM('manual', 'device') NOT NULL,
  measured_joints JSON NULL,
  UNIQUE KEY animation_frame_order (animations_id, frame_number),
  CONSTRAINT frame_animation_fk FOREIGN KEY (animations_id)
    REFERENCES animations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS frame_joints (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  animation_frames_id INT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  x DOUBLE NOT NULL,
  y DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  UNIQUE KEY frame_joint_name (animation_frames_id, name),
  CONSTRAINT joint_frame_fk FOREIGN KEY (animation_frames_id)
    REFERENCES animation_frames (id) ON DELETE CASCADE
);

-- A phone capture contains only the points the camera actually estimated.
-- Other joints are not inserted into these tables.
CREATE TABLE IF NOT EXISTS phone_captures (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  origin VARCHAR(32) NOT NULL
);

CREATE TABLE IF NOT EXISTS phone_capture_joints (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  phone_captures_id INT UNSIGNED NOT NULL,
  name VARCHAR(32) NOT NULL,
  x DOUBLE NOT NULL,
  y DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  UNIQUE KEY capture_joint_name (phone_captures_id, name),
  CONSTRAINT capture_joint_fk FOREIGN KEY (phone_captures_id)
    REFERENCES phone_captures (id) ON DELETE CASCADE
);
