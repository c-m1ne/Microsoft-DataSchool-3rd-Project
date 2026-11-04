import { env } from './config/env';

export function App() {
  return (
    <main style={{ fontFamily: 'sans-serif', padding: 40 }}>
      <h1>MAPS · Data Migration Workflow</h1>
      <p>환경: {env.appEnv}</p>
    </main>
  );
}
