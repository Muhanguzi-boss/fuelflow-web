import { zodResolver } from '@hookform/resolvers/zod';
import { Flame } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { useAuth } from '../auth/AuthContext';
import { Field, FormError, inputCls } from '../components/forms';
import { Button } from '../components/ui';
import { errorMessage } from '../lib/api';

const schema = z.object({
  identifier: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
});
type Values = z.infer<typeof schema>;

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  if (user) return <Navigate to={from} replace />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-orange-700 text-white">
            <Flame className="size-6" />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">FuelFlow</h1>
            <p className="text-sm text-slate-500">Petrol station management</p>
          </div>
        </div>
        <form
          className="space-y-4"
          noValidate
          onSubmit={handleSubmit(async (v) => {
            setError(null);
            try {
              await login(v.identifier, v.password);
              navigate(from, { replace: true });
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          <FormError message={error} />
          <Field label="Username or email" error={errors.identifier?.message}>
            <input className={inputCls} autoComplete="username" autoFocus {...register('identifier')} />
          </Field>
          <Field label="Password" error={errors.password?.message}>
            <input type="password" className={inputCls} autoComplete="current-password" {...register('password')} />
          </Field>
          <Button type="submit" className="w-full" loading={isSubmitting}>
            Sign in
          </Button>
        </form>
      </div>
    </div>
  );
}
