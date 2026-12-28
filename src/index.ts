import { Hono } from 'hono';
import { authRoutes } from './server/routes/auth.ts';
import { gasRoutes } from './server/routes/gas.ts';

const app = new Hono<{ Bindings: Env }>();

app.get('/api/health', (c) => c.json({ ok: true }));
app.route('/api/auth', authRoutes);
app.route('/api/gas', gasRoutes);

export default app;
