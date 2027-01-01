import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2, Plus, X } from 'lucide-react'
import { Controller, useFieldArray, useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PHONE_ERROR, formatPhone, isValidPhone } from '@/features/people/phone-utils'
import {
  MAX_ADDITIONAL_EMAILS,
  ROLE_LABELS,
  ROLES,
  repeatedEmailIndexes,
} from '@/features/people/person-utils'

const personFormSchema = z
  .object({
    firstName: z.string().trim().min(1, { error: 'First name is required' }),
    lastName: z.string().trim().min(1, { error: 'Last name is required' }),
    email: z.union([z.literal(''), z.email({ error: 'Enter a valid email' })]),
    // Objects, not strings: what useFieldArray needs. Blank rows are ignored.
    additionalEmails: z
      .array(
        z.object({
          value: z
            .string()
            .trim()
            .pipe(z.union([z.literal(''), z.email({ error: 'Enter a valid email' })])),
        }),
      )
      .max(MAX_ADDITIONAL_EMAILS),
    /** The list as it was when the form opened: saved only if it was edited. */
    additionalEmailsAtOpen: z.array(z.string()),
    phone: z.string().trim().refine(isValidPhone, { error: PHONE_ERROR }),
    birthday: z.string(), // yyyy-mm-dd from <input type="date">, or ''
    sex: z.enum(['', 'male', 'female']),
    notes: z.string(),
    role: z.enum(ROLES),
  })
  .superRefine((values, ctx) => {
    const addresses = values.additionalEmails.map((e) => e.value)
    for (const index of repeatedEmailIndexes(values.email, addresses)) {
      ctx.addIssue({
        code: 'custom',
        path: ['additionalEmails', index, 'value'],
        message: 'This address is already listed',
      })
    }
  })

export type PersonFormValues = z.infer<typeof personFormSchema>

interface PersonFormProps {
  defaultValues?: PersonFormValues
  onSubmit: (values: PersonFormValues) => Promise<void>
  submitLabel: string
  /** Email changes are admin-only (the DB trigger enforces it too). */
  canEditEmail: boolean
  /** Role and notes are admin-only fields. */
  canEditRole: boolean
  canEditNotes: boolean
  /** An admin can't demote their own role (issue #44) — lock the selector. */
  roleLocked?: boolean
  serverError?: string | null
}

const emptyValues: PersonFormValues = {
  firstName: '',
  lastName: '',
  email: '',
  additionalEmails: [],
  additionalEmailsAtOpen: [],
  phone: '',
  birthday: '',
  sex: '',
  notes: '',
  role: 'member',
}

export function PersonForm({
  defaultValues,
  onSubmit,
  submitLabel,
  canEditEmail,
  canEditRole,
  canEditNotes,
  roleLocked,
  serverError,
}: PersonFormProps) {
  const form = useForm<PersonFormValues>({
    resolver: zodResolver(personFormSchema),
    defaultValues: defaultValues ?? emptyValues,
  })
  const { errors, isSubmitting } = form.formState
  const additionalEmails = useFieldArray({
    control: form.control,
    name: 'additionalEmails',
  })

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
      noValidate
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="firstName">First name</Label>
          <Input id="firstName" {...form.register('firstName')} />
          {errors.firstName && (
            <p className="text-destructive text-sm">{errors.firstName.message}</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="lastName">Last name</Label>
          <Input id="lastName" {...form.register('lastName')} />
          {errors.lastName && (
            <p className="text-destructive text-sm">{errors.lastName.message}</p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Primary email</Label>
        <Input
          id="email"
          type="email"
          disabled={!canEditEmail}
          {...form.register('email')}
        />
        {!canEditEmail && (
          <p className="text-muted-foreground text-xs">
            Only admins can change the primary email.
          </p>
        )}
        {errors.email && (
          <p className="text-destructive text-sm">{errors.email.message}</p>
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm leading-none font-medium">
          Additional email addresses
        </legend>
        {additionalEmails.fields.map((field, index) => {
          const error = errors.additionalEmails?.[index]?.value
          return (
            <div key={field.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Input
                  type="email"
                  aria-label={`Additional email address ${index + 1}`}
                  aria-invalid={!!error}
                  {...form.register(`additionalEmails.${index}.value`)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 sm:size-9"
                  aria-label={`Remove additional email address ${index + 1}`}
                  title="Remove"
                  onClick={() => additionalEmails.remove(index)}
                >
                  <X className="size-4" />
                </Button>
              </div>
              {error && <p className="text-destructive text-sm">{error.message}</p>}
            </div>
          )
        })}
        {additionalEmails.fields.length < MAX_ADDITIONAL_EMAILS && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 self-start sm:min-h-8"
            onClick={() => additionalEmails.append({ value: '' })}
          >
            <Plus className="size-4" />
            Add email address
          </Button>
        )}
        <p className="text-muted-foreground text-xs">
          These get a copy of the emails LSCroster sends about rosters and plans. They
          can't be used to sign in.
        </p>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="phone">Phone</Label>
          <Input
            id="phone"
            type="tel"
            placeholder="0412 345 678"
            {...form.register('phone', {
              onBlur: (e) => {
                // Tidy the displayed number once the field loses focus, but
                // never touch an invalid value the user is still fixing.
                const formatted = formatPhone(e.target.value)
                if (formatted && isValidPhone(formatted)) {
                  form.setValue('phone', formatted, { shouldValidate: true })
                }
              },
            })}
          />
          {errors.phone && (
            <p className="text-destructive text-sm">{errors.phone.message}</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="birthday">Birthday</Label>
          <Input id="birthday" type="date" {...form.register('birthday')} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="sex">Sex</Label>
        <Controller
          control={form.control}
          name="sex"
          render={({ field }) => (
            <Select
              value={field.value === '' ? 'unset' : field.value}
              onValueChange={(v) => field.onChange(v === 'unset' ? '' : v)}
            >
              <SelectTrigger id="sex" className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">Not recorded</SelectItem>
                <SelectItem value="male">Male</SelectItem>
                <SelectItem value="female">Female</SelectItem>
              </SelectContent>
            </Select>
          )}
        />
        <p className="text-muted-foreground text-xs">
          Used by scheduling rules (e.g. vocal balance). Visible to everyone signed in.
        </p>
      </div>

      {canEditRole && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="role">Role</Label>
          <Controller
            control={form.control}
            name="role"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={roleLocked}
              >
                <SelectTrigger id="role" className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((role) => (
                    <SelectItem key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {roleLocked && (
            <p className="text-muted-foreground text-xs">
              Another admin must change your role.
            </p>
          )}
        </div>
      )}

      {canEditNotes && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="notes">Notes</Label>
          <Textarea id="notes" rows={3} {...form.register('notes')} />
          <p className="text-muted-foreground text-xs">
            Visible to admins and coordinators.
          </p>
        </div>
      )}

      {serverError && <p className="text-destructive text-sm">{serverError}</p>}

      <div className="flex justify-end">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
