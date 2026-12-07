import { signupRequestSchema, type SignupRequest } from '@adspherio/shared';
import { Megaphone, MonitorSmartphone } from 'lucide-react';
import { Link, useNavigate } from 'react-router';

import { Checkbox } from '@/components/ui/checkbox';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  SubmitButton,
  useZodForm,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { AuthHeading } from '@/layouts/AuthLayout';
import { apiRequest } from '@/lib/api/client';
import { applyFieldErrors } from '@/lib/api/errors';
import { cn } from '@/lib/utils';

import { PasswordHint, PasswordInput } from './PasswordInput';

const ROLES = [
  {
    value: 'advertiser',
    label: 'Advertiser',
    description: 'Run ads on Indian websites',
    icon: Megaphone,
  },
  {
    value: 'publisher',
    label: 'Publisher',
    description: 'Earn from ads on your website',
    icon: MonitorSmartphone,
  },
] as const;

/** Signup (AUTH-01): role, details, password and consent. */
export function SignupPage() {
  const navigate = useNavigate();
  const form = useZodForm(signupRequestSchema, {
    defaultValues: {
      role: 'advertiser',
      name: '',
      email: '',
      phone: '',
      password: '',
      acceptTerms: false as unknown as true,
    } as SignupRequest,
  });
  const password = form.watch('password');
  return (
    <>
      <AuthHeading title="Create your account" description="It takes about two minutes." />
      <Form
        form={form}
        warnOnLeave={false}
        onSubmit={async (values) => {
          try {
            await apiRequest('/auth/signup', { method: 'POST', auth: false, body: values });
            void navigate(`/check-email?email=${encodeURIComponent(values.email)}`, {
              replace: true,
            });
          } catch (error) {
            if (
              !applyFieldErrors(error, form.setError, [
                'role',
                'name',
                'email',
                'phone',
                'password',
                'acceptTerms',
              ])
            )
              throw error;
          }
        }}
      >
        <FormField
          control={form.control}
          name="role"
          render={({ field }) => (
            <FormItem>
              <FormLabel>I want to</FormLabel>
              <div role="radiogroup" className="grid grid-cols-2 gap-3">
                {ROLES.map((role) => (
                  <button
                    key={role.value}
                    type="button"
                    role="radio"
                    aria-checked={field.value === role.value}
                    onClick={() => field.onChange(role.value)}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-control border p-3 text-left transition-colors',
                      field.value === role.value
                        ? 'border-primary bg-brand-light-blue'
                        : 'hover:border-primary/50',
                    )}
                  >
                    <role.icon className="size-5 text-brand-blue" />
                    <span className="text-sm font-semibold text-brand-navy">{role.label}</span>
                    <span className="text-xs text-muted-foreground">{role.description}</span>
                  </button>
                ))}
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Your name</FormLabel>
              <FormControl>
                <Input {...field} autoComplete="name" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Work email</FormLabel>
              <FormControl>
                <Input {...field} type="email" autoComplete="email" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="phone"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Mobile number</FormLabel>
              <FormControl>
                <Input {...field} type="tel" autoComplete="tel" placeholder="98765 43210" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Password</FormLabel>
              <FormControl>
                <PasswordInput {...field} autoComplete="new-password" />
              </FormControl>
              <PasswordHint value={password} />
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="acceptTerms"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-start gap-2">
                <FormControl>
                  <Checkbox
                    checked={field.value === true}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    onBlur={field.onBlur}
                  />
                </FormControl>
                <FormDescription className="text-sm text-foreground">
                  I accept the{' '}
                  <Link
                    to="/legal/terms"
                    target="_blank"
                    className="text-brand-blue hover:underline"
                  >
                    Terms of Service
                  </Link>{' '}
                  and the{' '}
                  <Link
                    to="/legal/privacy"
                    target="_blank"
                    className="text-brand-blue hover:underline"
                  >
                    Privacy Policy
                  </Link>
                  .
                </FormDescription>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        <SubmitButton className="w-full" pendingLabel="Creating account…">
          Create account
        </SubmitButton>
      </Form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-brand-blue hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
