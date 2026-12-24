import type { FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { useLogin, useRegister } from '../auth/useAuth';
import { Button, ErrorMessage, TextField } from '../components/ui';
import { ApiError } from '../lib/api';

/** Login and register share one form; register adds the name field. */
export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const isRegister = mode === 'register';
  const location = useLocation();
  const loginMutation = useLogin();
  const registerMutation = useRegister();
  const { error, isPending } = isRegister ? registerMutation : loginMutation;
  const fields = error instanceof ApiError ? error.fields : {};

  // On success the user is stored and GuestOnly redirects to the app.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = {
      email: String(form.get('email')),
      password: String(form.get('password')),
    };
    if (isRegister) registerMutation.mutate({ ...credentials, name: String(form.get('name')) });
    else loginMutation.mutate(credentials);
  }

  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <p className="text-lg font-semibold tracking-tight text-indigo-700">DocCascade</p>
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">
        {isRegister ? 'Create your account' : 'Log in'}
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        Ask questions about your team's documents and get answers with exact sources.
      </p>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {error && <ErrorMessage error={error} />}
        {isRegister && (
          <TextField
            label="Name"
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            error={fields.name}
          />
        )}
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          error={fields.email}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          minLength={isRegister ? 8 : undefined}
          hint={isRegister ? 'At least 8 characters' : undefined}
          error={fields.password}
        />
        <Button type="submit" className="w-full" disabled={isPending}>
          {isPending ? 'Please wait…' : isRegister ? 'Create account' : 'Log in'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-slate-600">
        {isRegister ? 'Already have an account? ' : 'New to DocCascade? '}
        <Link
          to={isRegister ? '/login' : '/register'}
          state={location.state}
          className="font-medium text-indigo-700 hover:underline"
        >
          {isRegister ? 'Log in' : 'Create an account'}
        </Link>
      </p>
    </main>
  );
}
