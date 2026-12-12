import 'dotenv/config';
import mysql from 'mysql2/promise';

const ssl = process.env.DB_SSL === 'true'
  ? { rejectUnauthorized: true, ca: process.env.DB_SSL_CA?.replaceAll('\\n', '\n') }
  : undefined;

// The website alone connects to MySQL. The phone sends HTTP requests to the website.
export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  timezone: 'Z',
  ssl,
  connectionLimit: 5,
  queueLimit: 30,
  connectTimeout: 8000
});
