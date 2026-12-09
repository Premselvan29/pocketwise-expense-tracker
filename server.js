const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const requiredEnv = ['DB_HOST', 'DB_USER', 'DB_NAME', 'JWT_SECRET'];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);
if (missingEnv.length) {
  console.error(`Missing environment variables: ${missingEnv.join(', ')}. Run npm run setup to configure the database.`);
  process.exit(1);
}

const app = express();
const port = Number(process.env.PORT) || 3100;
const host = process.env.APP_HOST || '127.0.0.1';
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD_B64 !== undefined
    ? Buffer.from(process.env.DB_PASSWORD_B64, 'base64').toString('utf8')
    : process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  connectTimeout: 4000,
  decimalNumbers: true,
  dateStrings: true
});

app.disable('x-powered-by');
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const allowedTypes = new Set(['income', 'expense']);
const categories = {
  income: new Set(['Salary', 'Freelance', 'Investment', 'Gift', 'Other']),
  expense: new Set(['Food', 'Transport', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Other'])
};

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function tokenFor(user) {
  return jwt.sign({ sub: String(user.id), name: user.name, email: user.email }, process.env.JWT_SECRET, { expiresIn: '8h' });
}

function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return sendError(res, 401, 'Please sign in to continue.');
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return sendError(res, 401, 'Your session has expired. Please sign in again.');
  }
}

function validateTransaction(body) {
  const { type, category, description, amount, date } = body || {};
  if (!allowedTypes.has(type)) return 'Choose income or expense.';
  if (typeof category !== 'string' || !categories[type].has(category)) return 'Choose a valid category for this transaction.';
  if (typeof description !== 'string' || !description.trim() || description.trim().length > 160) return 'Description must be between 1 and 160 characters.';
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 9999999999.99) return 'Enter an amount greater than zero.';
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Choose a valid transaction date.';
  const [year, month, day] = date.split('-').map(Number);
  const parsedDate = new Date(Date.UTC(year, month - 1, day));
  if (parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day) return 'Choose a valid transaction date.';
  return null;
}

function databaseMessage(error) {
  if (error.code === 'ER_ACCESS_DENIED_ERROR' || error.code === 'ER_DBACCESS_DENIED_ERROR') {
    return 'MySQL rejected the app credentials. Check the database username and password in your setup.';
  }
  if (error.code === 'ER_BAD_DB_ERROR' || error.code === 'ER_NO_SUCH_TABLE') {
    return 'The Pocketwise database or tables are missing. Run database/schema.sql in MySQL Workbench, or check the Docker database service.';
  }
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET',
    'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_CON_COUNT_ERROR',
    'ER_SERVER_SHUTDOWN'].includes(error.code)) {
    return 'Pocketwise cannot reach MySQL. Start MySQL and check the database host and port.';
  }
  return null;
}

async function checkDatabase() {
  await pool.query({ sql: 'SELECT id FROM users LIMIT 0', timeout: 4000 });
  await pool.query({ sql: 'SELECT id FROM transactions LIMIT 0', timeout: 4000 });
}

app.get('/api/health', async (req, res) => {
  try {
    await checkDatabase();
    res.json({ app: 'pocketwise', status: 'ready' });
  } catch (error) {
    console.error('MySQL health check failed:', error.code || error.name);
    sendError(res, 503, databaseMessage(error) || 'MySQL could not verify the Pocketwise tables. Check the server terminal.');
  }
});

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (name.length < 2 || name.length > 80) return sendError(res, 400, 'Name must be between 2 and 80 characters.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) return sendError(res, 400, 'Enter a valid email address.');
    if (password.length < 8) return sendError(res, 400, 'Use a password with at least 8 characters.');
    if (Buffer.byteLength(password, 'utf8') > 72) return sendError(res, 400, 'This password is too long. Use a shorter password.');
    const passwordHash = await bcrypt.hash(password, 12);
    const [result] = await pool.execute('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', [name, email, passwordHash]);
    const user = { id: result.insertId, name, email };
    return res.status(201).json({ token: tokenFor(user), user });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return sendError(res, 409, 'An account with this email already exists.');
    next(error);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) return sendError(res, 400, 'Enter your email and password.');
    const [rows] = await pool.execute('SELECT id, name, email, password_hash FROM users WHERE email = ?', [email]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return sendError(res, 401, 'Email or password is incorrect.');
    return res.json({ token: tokenFor(user), user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    next(error);
  }
});

app.get('/api/auth/me', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT id, name, email FROM users WHERE id = ?', [req.user.sub]);
    if (!rows[0]) return sendError(res, 401, 'Account not found. Please sign in again.');
    res.json({ user: rows[0] });
  } catch (error) {
    next(error);
  }
});

app.get('/api/transactions/summary', requireAuth, async (req, res, next) => {
  try {
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : new Date().toISOString().slice(0, 7);
    const [totals] = await pool.execute(
      `SELECT
        COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expenses,
        COUNT(*) AS transaction_count
       FROM transactions
       WHERE user_id = ? AND transaction_date >= ? AND transaction_date < DATE_ADD(?, INTERVAL 1 MONTH)`,
      [req.user.sub, `${month}-01`, `${month}-01`]
    );
    const [breakdown] = await pool.execute(
      `SELECT category, SUM(amount) AS total
       FROM transactions
       WHERE user_id = ? AND type = 'expense' AND transaction_date >= ? AND transaction_date < DATE_ADD(?, INTERVAL 1 MONTH)
       GROUP BY category ORDER BY total DESC`,
      [req.user.sub, `${month}-01`, `${month}-01`]
    );
    const income = Number(totals[0].income);
    const expenses = Number(totals[0].expenses);
    res.json({ month, income, expenses, balance: income - expenses, transactionCount: Number(totals[0].transaction_count), breakdown });
  } catch (error) {
    next(error);
  }
});

app.get('/api/transactions', requireAuth, async (req, res, next) => {
  try {
    const conditions = ['user_id = ?'];
    const params = [req.user.sub];
    if (allowedTypes.has(req.query.type)) {
      conditions.push('type = ?');
      params.push(req.query.type);
    }
    if (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
      conditions.push('transaction_date >= ? AND transaction_date < DATE_ADD(?, INTERVAL 1 MONTH)');
      params.push(`${req.query.month}-01`, `${req.query.month}-01`);
    }
    const [rows] = await pool.execute(
      `SELECT id, type, category, description, amount, transaction_date AS date, created_at
       FROM transactions WHERE ${conditions.join(' AND ')} ORDER BY transaction_date DESC, id DESC LIMIT 200`,
      params
    );
    res.json({ transactions: rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/transactions', requireAuth, async (req, res, next) => {
  try {
    const validationError = validateTransaction(req.body);
    if (validationError) return sendError(res, 400, validationError);
    const { type, category, description, amount, date } = req.body;
    const [result] = await pool.execute(
      'INSERT INTO transactions (user_id, type, category, description, amount, transaction_date) VALUES (?, ?, ?, ?, ?, ?)',
      [req.user.sub, type, category, description.trim(), Number(amount), date]
    );
    const [rows] = await pool.execute(
      'SELECT id, type, category, description, amount, transaction_date AS date FROM transactions WHERE id = ? AND user_id = ?',
      [result.insertId, req.user.sub]
    );
    res.status(201).json({ transaction: rows[0] });
  } catch (error) {
    next(error);
  }
});

app.put('/api/transactions/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return sendError(res, 400, 'Invalid transaction ID.');
    const validationError = validateTransaction(req.body);
    if (validationError) return sendError(res, 400, validationError);
    const { type, category, description, amount, date } = req.body;
    const [result] = await pool.execute(
      'UPDATE transactions SET type = ?, category = ?, description = ?, amount = ?, transaction_date = ? WHERE id = ? AND user_id = ?',
      [type, category, description.trim(), Number(amount), date, id, req.user.sub]
    );
    if (!result.affectedRows) return sendError(res, 404, 'Transaction not found.');
    const [rows] = await pool.execute(
      'SELECT id, type, category, description, amount, transaction_date AS date FROM transactions WHERE id = ? AND user_id = ?',
      [id, req.user.sub]
    );
    res.json({ transaction: rows[0] });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/transactions/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return sendError(res, 400, 'Invalid transaction ID.');
    const [result] = await pool.execute('DELETE FROM transactions WHERE id = ? AND user_id = ?', [id, req.user.sub]);
    if (!result.affectedRows) return sendError(res, 404, 'Transaction not found.');
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use('/api', (req, res) => sendError(res, 404, 'API route not found.'));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return sendError(res, 400, 'The request contains invalid JSON.');
  if (error.type === 'entity.too.large') return sendError(res, 413, 'The request is too large.');
  console.error('Request failed:', error.code || error.name);
  const detail = databaseMessage(error);
  if (detail) return sendError(res, 503, detail);
  return sendError(res, 500, 'The server could not complete the request. Check the server terminal.');
});

const server = app.listen(port, host, () => {
  console.log(`Pocketwise is available at http://localhost:${port}`);
  checkDatabase().catch((error) => console.error(databaseMessage(error) || error.message));
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Stop the other server or change PORT in .env.`);
  } else {
    console.error('Pocketwise could not start:', error.message);
  }
  process.exit(1);
});
