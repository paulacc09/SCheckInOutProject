const mysql = require('mysql2/promise');
require('dotenv').config();
const { runMigrations } = require('./migrate');

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  timezone: 'Z',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000
});

let migrationsReady = Promise.resolve();

if (process.env.SKIP_DB_INIT_CHECK !== 'true') {
  migrationsReady = pool.getConnection()
    .then(async conn => {
      console.log('✅ Conexión a MySQL exitosa');
      conn.release();
      try {
        await runMigrations(pool);
        console.log('✅ Migraciones de BD verificadas');
      } catch (migErr) {
        console.error('⚠️ Error verificando migraciones:', migErr.message);
      }
    })
    .catch(err => {
      console.error('❌ Error conectando a MySQL:', err.message);
      process.exit(1);
    });
}

pool.migrationsReady = migrationsReady;

module.exports = pool;