import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { Brand } from '../components/Brand';
import { LoginForm } from '../components/LoginForm';
import { accessTokenStore } from '../lib/auth/accessTokenStore';

const loginSearchSchema = z.object({
  redirect: z.string().optional(),
});

export const Route = createFileRoute('/login')({
  validateSearch: loginSearchSchema,
  beforeLoad() {
    if (accessTokenStore.get() !== null) {
      throw redirect({ to: '/' });
    }
  },
  component: LoginPage,
});

function LoginPage() {
  return (
    <main className="login">
      <section className="port-scene">
        <Brand />
        <div className="scene-label">Maritime operations</div>
      </section>
      <section className="credentials">
        <div>
          <Brand />
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
