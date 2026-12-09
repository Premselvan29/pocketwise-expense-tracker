'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
const configFile = path.join(root, '.env');
const schemaFile = path.join(root, 'database', 'schema.sql');

async function configure() {
  if (!process.stdin.isTTY) throw new Error('Open a terminal in the project folder and run npm run setup.');
  let previous = {};
  try {
    previous = dotenv.parse(await fs.readFile(configFile));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (muted) return callback();
      process.stdout.write(chunk, encoding, callback);
    }
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  terminal.on('SIGINT', () => {
    console.log('\nSetup cancelled.');
    process.exit(130);
  });
  let host, port, user, password;
  try {
    const ask = async (label, fallback) =>
      (await terminal.question(label + ' [' + fallback + ']: ')).trim() || fallback;
    console.log('Enter the connection details you use in MySQL Workbench. Press Enter to accept the values in brackets.');
    host = await ask('MySQL host', previous.DB_HOST || '127.0.0.1');
    port = Number(await ask('MySQL port', previous.DB_PORT || '3306'));
    user = await ask('MySQL username', previous.DB_USER || 'root');
    const savedPassword = previous.DB_PASSWORD_B64
      ? Buffer.from(previous.DB_PASSWORD_B64, 'base64').toString('utf8')
      : previous.DB_PASSWORD;
    process.stdout.write(savedPassword === undefined
      ? 'MySQL password (typing stays hidden): '
      : 'MySQL password (Enter keeps the saved password): ');
    muted = true;
    password = await terminal.question('');
    muted = false;
    console.log();
    if (!password && savedPassword !== undefined) password = savedPassword;
  } finally {
    terminal.close();
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a MySQL port between 1 and 65535.');
  if (!/^[a-zA-Z0-9.:[\]_-]+$/.test(host) || !/^[a-zA-Z0-9_.@$-]+$/.test(user)) {
    throw new Error('Enter the host and username from your database connection.');
  }

  const connection = await mysql.createConnection({
    host, port, user, password, connectTimeout: 5000, multipleStatements: true
  });
  try {
    // Execute the bundled schema only. User input never becomes SQL.
    await connection.query(await fs.readFile(schemaFile, 'utf8'));
  } finally {
    await connection.end();
  }

  const jwt = /^[0-9a-f]{64}$/.test(previous.JWT_SECRET || '')
    ? previous.JWT_SECRET
    : randomBytes(32).toString('hex');
  const lines = [
    'PORT=3100',
    'DB_HOST=' + host,
    'DB_PORT=' + port,
    'DB_USER=' + user,
    'DB_PASSWORD_B64=' + Buffer.from(password, 'utf8').toString('base64'),
    'DB_NAME=pocketwise_tracker',
    'JWT_SECRET=' + jwt,
    ''
  ];
  const temporary = configFile + '.setup-' + randomBytes(6).toString('hex');
  try {
    await fs.writeFile(temporary, lines.join('\n'), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, configFile);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  console.log('MySQL connection and tables are ready. Run npm start and open http://localhost:3100.');
}

configure().catch((error) => {
  if (['ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR'].includes(error.code)) {
    console.error('MySQL rejected the connection. Use the same host, port, username and password that work in MySQL Workbench.');
  } else if (['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND'].includes(error.code)) {
    console.error('Could not reach MySQL. Start MySQL Server and check the host and port.');
  } else {
    console.error('Setup stopped:', error.message);
  }
  process.exitCode = 1;
});
