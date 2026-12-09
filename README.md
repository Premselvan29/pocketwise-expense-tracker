# Pocketwise Expense Tracker

A full-stack expense tracker built with HTML, CSS, JavaScript, Node.js, Express and MySQL. The dashboard supports account registration and sign-in, income and expense categories, transaction creation and editing, monthly filters, a balance summary and a spending chart. MySQL stores accounts and transactions. The app hashes account passwords and scopes each transaction query to the signed-in account.

## Run on Windows with your existing MySQL Server

Use Node.js 22 or newer. MySQL Workbench is useful for finding your connection details. MySQL Server itself must be running.

1. Extract the ZIP. Open the folder containing `package.json`, `server.js` and this README.
2. In File Explorer, press **Alt+D**, type **cmd**, and press **Enter**. Run:

   ```cmd
   npm ci
   npm run setup
   ```

3. Enter the host, port, username and MySQL password from your working MySQL Workbench connection. Enter accepts the displayed default for host, port and username. Password keystrokes are hidden on purpose. Use a MySQL account allowed to create the `pocketwise_tracker` database and tables.

   Setup verifies the connection, applies `database/schema.sql`, and writes a local `.env` file with a random signing secret. The schema is safe to apply again to an existing Pocketwise database. Setup leaves an existing configuration in place if it cannot finish.

4. When you see **MySQL connection and tables are ready**, run:

   ```cmd
   npm start
   ```

5. Keep the terminal open. Open [Pocketwise](http://localhost:3100), choose **Create an account** and set a password of at least eight characters. This is your Pocketwise password. It is separate from the MySQL password you entered during setup.

## Run on Windows with Docker Desktop

If you prefer a separate MySQL instance for this project, open Docker Desktop and double-click **start-docker-windows.cmd**. The first run downloads images, starts MySQL and the app, and opens the browser once the app is ready. The launcher generates the credentials. A Docker volume stores the data between restarts.

Run `docker compose --env-file .env.docker down` from the project folder to stop the Docker services. Run one version at a time because both use port 3100.

## Check your setup

Open [the health endpoint](http://localhost:3100/api/health). A ready app returns `{"app":"pocketwise","status":"ready"}`.

- **MySQL rejected the connection.** Run `npm run setup` and enter the credentials that work in MySQL Workbench. If Workbench asks for a password and rejects it too, check the database login with your server administrator.
- **MySQL is unreachable.** Start the MySQL service and check the host and port.
- **Cannot open localhost.** Check that `npm start` is still running, or that the Docker launcher completed. The browser must open the address served by Node.js to use the API.

## REST API

| Method and endpoint | Purpose |
| --- | --- |
| GET /api/health | Check database connectivity |
| POST /api/auth/register | Register an account |
| POST /api/auth/login | Sign in |
| GET /api/auth/me | Read the current account |
| GET /api/transactions | List transactions with month and type filters |
| GET /api/transactions/summary | Read monthly totals and category totals |
| POST /api/transactions | Add a transaction |
| PUT /api/transactions/:id | Update a transaction |
| DELETE /api/transactions/:id | Delete a transaction |

Protected routes accept a bearer token. The dashboard and API use the same server.

## GitHub

Commit the extracted source, including `.env.example`, `package-lock.json` and the SQL schema. `.gitignore` excludes the actual `.env`, Docker credentials and installed dependencies. GitHub stores the source. Running the app online requires a host for Node.js and MySQL.
