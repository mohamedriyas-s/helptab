'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { Button, Input, PasswordInput } from '@/components/ui';
import { apiClient } from '@/lib/api/client';
import { endpoints } from '@/lib/api/endpoints';
import { setAdminSessionMarker } from '@/lib/auth/session';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [hydrated, setHydrated] = React.useState(false);
  const [cooldownSeconds, setCooldownSeconds] = React.useState(0);

  React.useEffect(() => {
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  const form = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const loginMutation = useMutation({
    mutationFn: async (data: LoginForm) => {
      const res = await apiClient.post(endpoints.auth.adminLogin, data);
      return res.data.data;
    },
    onSuccess: () => {
      setAdminSessionMarker();
      toast.success('Logged in successfully');
      router.push('/');
    },
    onError: (error: AxiosError<{ message?: string }>) => {
      if (error?.response?.status === 429) {
        const retryAfter = Number(error.response.headers?.['retry-after']);
        setCooldownSeconds(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60);
        toast.error('Too many failed attempts. Please try again later.', { id: 'login-error' });
        return;
      }

      const rawMessage = error?.response?.data?.message;
      const message =
        (typeof rawMessage === 'string' && !rawMessage.startsWith('ThrottlerException')
          ? rawMessage
          : null) ||
        (error?.response
          ? 'Invalid credentials. Please try again.'
          : 'Unable to connect to backend server.');
      toast.error(message, { id: 'login-error' });
    },
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F8F7]">
      <div className="w-full max-w-sm">
        {/* Card */}
        <div className="card p-8">
          {/* Logo */}
          <div className="mb-8 flex flex-col items-center gap-2">
            <img
              src="/images/admin-logo.svg"
              alt="HelpTab"
              className="h-20 w-20 rounded-2xl object-contain"
            />
            <p className="text-sm text-[#9CA3AF]">Admin Operations Console</p>
          </div>

          <form
            method="post"
            onSubmit={form.handleSubmit((d) => {
              if (cooldownSeconds > 0) return;
              loginMutation.mutate(d);
            })}
            className="space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Sign in</h2>
              <p className="mt-0.5 text-sm text-[#6B7280]">Enter your admin credentials</p>
            </div>
            <Input
              label="Email Address"
              placeholder="admin@helptab.in"
              type="email"
              error={form.formState.errors.email?.message}
              {...form.register('email')}
            />
            <PasswordInput
              label="Password"
              placeholder="••••••••"
              error={form.formState.errors.password?.message}
              {...form.register('password')}
            />
            <Button
              type="submit"
              className="w-full"
              loading={loginMutation.isPending}
              disabled={!hydrated || cooldownSeconds > 0}
            >
              {cooldownSeconds > 0 ? `Try again in ${cooldownSeconds}s` : 'Sign in'}
            </Button>
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-[#9CA3AF]">
          HelpTab Admin Panel · Restricted access
        </p>
      </div>
    </div>
  );
}
