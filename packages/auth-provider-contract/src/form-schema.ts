/** Framework-neutral, JSON-only authentication form and challenge descriptors. */
export type AuthFormFieldType =
  | 'text' | 'password' | 'number' | 'select' | 'checkbox' | 'otp'
  | 'captcha' | 'qrcode' | 'device-approval' | 'custom';

export type AuthFormSemantic = 'identifier' | 'password' | 'otp' | 'tenant' | 'captcha' | 'none';

export interface AuthFormOption {
  value: string;
  label: string;
}

export interface AuthFormValidation {
  format?: 'email' | 'phone' | 'url' | 'pattern';
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  length?: number;
}

export interface AuthFormField {
  id: string;
  type: AuthFormFieldType;
  label: string;
  required?: boolean;
  secret?: boolean;
  inputMode?: 'text' | 'email' | 'tel' | 'numeric' | 'url';
  semantic?: AuthFormSemantic;
  placeholder?: string;
  help?: string;
  options?: AuthFormOption[];
  validation?: AuthFormValidation;
  /** Local deployment renderer key. Never a URL or executable source. */
  renderer?: string;
  readOnly?: boolean;
}

export interface AuthFormAction { key: string; label: string; fieldIds?: string[]; availableAt?: string; }
export interface AuthFormSchema {
  version: 1;
  fields: AuthFormField[];
  operations?: Array<'signIn' | 'signUp' | 'resetPassword'>;
  submitLabel?: string;
  actions?: AuthFormAction[];
  notice?: { kind: "info" | "error"; message: string };
}

export type AuthChallengeKind = 'otp' | 'qrcode' | 'device-approval' | string;
export type AuthChallengeStatus = 'pending' | 'scanned' | 'confirming' | 'confirmed' | 'expired' | 'rejected';

export interface AuthChallengeSchema {
  kind: AuthChallengeKind;
  challengeId: string;
  status: AuthChallengeStatus;
  expiresAt: string;
  form?: AuthFormSchema;
  /** Short-lived opaque data for local QR generation; never a provider token. */
  payload?: string;
  polling?: { intervalMs: number; timeoutMs: number };
}

const FIELD_TYPES = new Set<AuthFormFieldType>([
  'text', 'password', 'number', 'select', 'checkbox', 'otp', 'captcha', 'qrcode', 'device-approval', 'custom',
]);
const SEMANTICS = new Set<AuthFormSemantic>(['identifier', 'password', 'otp', 'tenant', 'captcha', 'none']);
const CHALLENGE_STATUS = new Set<AuthChallengeStatus>(['pending', 'scanned', 'confirming', 'confirmed', 'expired', 'rejected']);
const SAFE_KEY = /^[a-z][a-z0-9._:-]{0,63}$/;

export function assertAuthFormSchema(value: unknown, options: { maxFields?: number } = {}): asserts value is AuthFormSchema {
  const maxFields = options.maxFields || 64;
  if (!isRecord(value) || hasUnknownKeys(value, ['version', 'fields', 'operations', 'submitLabel', 'actions', 'notice']) || value.version !== 1 || !Array.isArray(value.fields) || value.fields.length > maxFields ||
      value.fields.length === 0 && value.submitLabel !== undefined) throw new Error('Invalid auth FormSchema');
  if (value.submitLabel !== undefined && (!isText(value.submitLabel, 100))) throw new Error('Invalid auth FormSchema submitLabel');
  if (value.operations !== undefined && (!Array.isArray(value.operations) || value.operations.length === 0 || value.operations.some(operation => !['signIn', 'signUp', 'resetPassword'].includes(operation as string)))) throw new Error('Invalid auth FormSchema operations');
  const seen = new Set<string>();
  for (const field of value.fields) {
    assertAuthFormField(field);
    if (seen.has(field.id)) throw new Error('Duplicate auth FormSchema field id');
    seen.add(field.id);
  }
  if (value.actions !== undefined) {
    const actionKeys = new Set<string>();
    if (!Array.isArray(value.actions) || value.actions.length === 0 || value.actions.length > 16) throw new Error('Invalid auth form actions');
    for (const action of value.actions) {
      if (!isRecord(action) || hasUnknownKeys(action, ['key', 'label', 'fieldIds', 'availableAt']) || typeof action.key !== 'string' || !SAFE_KEY.test(action.key) || !isText(action.label, 100) || actionKeys.has(action.key) ||
          action.fieldIds !== undefined && (!Array.isArray(action.fieldIds) || new Set(action.fieldIds).size !== action.fieldIds.length || action.fieldIds.some(id => !seen.has(id)))) throw new Error('Invalid auth form action');
      if (action.availableAt !== undefined && (!isText(action.availableAt, 100) || !Number.isFinite(Date.parse(action.availableAt)))) throw new Error("Invalid form action availability");
      actionKeys.add(action.key);
    }
  }

  if (value.notice !== undefined && (!isRecord(value.notice) || hasUnknownKeys(value.notice, ["kind", "message"]) || !["info", "error"].includes(value.notice.kind) || !isText(value.notice.message, 1000))) throw new Error("Invalid auth form notice");

}

export function assertAuthFormField(value: unknown): asserts value is AuthFormField {
  if (!isRecord(value) || hasUnknownKeys(value, ['id', 'type', 'label', 'required', 'secret', 'inputMode', 'semantic', 'placeholder', 'help', 'options', 'validation', 'renderer', 'readOnly']) || typeof value.id !== 'string' || !SAFE_KEY.test(value.id) || !FIELD_TYPES.has(value.type as AuthFormFieldType) ||
      !isText(value.label, 100) || value.required !== undefined && typeof value.required !== 'boolean' ||
      value.secret !== undefined && typeof value.secret !== 'boolean' ||
      value.readOnly !== undefined && typeof value.readOnly !== 'boolean' ||
      value.inputMode !== undefined && !['text', 'email', 'tel', 'numeric', 'url'].includes(value.inputMode) ||
      value.semantic !== undefined && !SEMANTICS.has(value.semantic as AuthFormSemantic) ||
      value.renderer !== undefined && !SAFE_KEY.test(String(value.renderer)) ||
      value.placeholder !== undefined && !isText(value.placeholder, 500) ||
      value.help !== undefined && !isText(value.help, 1000)) throw new Error('Invalid auth FormSchema field');
  if (value.options !== undefined) {
    if (!Array.isArray(value.options) || value.options.length > 100 || value.options.some(option => !isRecord(option) || hasUnknownKeys(option, ['value', 'label']) || !isText(option.value, 191) || !isText(option.label, 100))) {
      throw new Error('Invalid auth FormSchema options');
    }
  }
  if (value.validation !== undefined) assertValidation(value.validation);
}

export function assertAuthChallengeSchema(value: unknown): asserts value is AuthChallengeSchema {
  if (!isRecord(value) || hasUnknownKeys(value, ['kind', 'challengeId', 'status', 'expiresAt', 'form', 'payload', 'polling']) || !isText(value.kind, 64) || typeof value.challengeId !== 'string' || !SAFE_KEY.test(value.challengeId) ||
      !CHALLENGE_STATUS.has(value.status as AuthChallengeStatus) || !Number.isFinite(Date.parse(String(value.expiresAt))) ||
      value.payload !== undefined && (!isText(value.payload, 4096) || /^(?:https?:|javascript:)/i.test(value.payload)) ||
      value.polling !== undefined && (!isRecord(value.polling) || hasUnknownKeys(value.polling, ['intervalMs', 'timeoutMs']) || !Number.isInteger(value.polling.intervalMs) || value.polling.intervalMs < 250 || value.polling.intervalMs > 60000 ||
        !Number.isInteger(value.polling.timeoutMs) || value.polling.timeoutMs < value.polling.intervalMs || value.polling.timeoutMs > 30 * 60 * 1000)) {
    throw new Error('Invalid auth ChallengeSchema');
  }
  if (value.form !== undefined) assertAuthFormSchema(value.form);
}

export function assertAuthFormValues(values: unknown, schema: AuthFormSchema, maxBytes = 64 * 1024): asserts values is Record<string, unknown> {
  if (!isRecord(values)) throw new Error('Auth form values must be an object');
  const allowed = new Set(schema.fields.map(field => field.id));
  if (Object.keys(values).some(key => !allowed.has(key)) || JSON.stringify(values).length > maxBytes) throw new Error('Auth form values are invalid');
  for (const field of schema.fields) {
    const value = values[field.id];
    if (field.required && !field.readOnly && !['qrcode', 'device-approval'].includes(field.type) && (value === undefined || value === null || value === '')) throw new Error(`Missing auth field: ${field.id}`);
    if (value !== undefined && value !== null && ['object', 'function'].includes(typeof value)) throw new Error(`Auth field value is invalid: ${field.id}`);
    if (field.secret && typeof value === 'string' && value.length > 8192) throw new Error(`Auth secret field is too long: ${field.id}`);
  }
}

function assertValidation(value: unknown): void {
  if (!isRecord(value) || Object.keys(value).some(key => !['format', 'pattern', 'minLength', 'maxLength', 'min', 'max', 'length'].includes(key))) throw new Error('Invalid auth field validation');
  if (value.format !== undefined && !['email', 'phone', 'url', 'pattern'].includes(value.format)) throw new Error('Invalid auth field validation format');
  for (const key of ['minLength', 'maxLength', 'min', 'max', 'length']) if (value[key] !== undefined && (!Number.isInteger(value[key]) || value[key] < 0 || value[key] > 10000)) throw new Error('Invalid auth field validation range');
  if (value.pattern !== undefined && (!isText(value.pattern, 500) || value.pattern.includes('(?<'))) throw new Error('Invalid auth field validation pattern');
}
function isText(value: unknown, max: number): value is string { return typeof value === 'string' && value.length > 0 && value.length <= max; }
function hasUnknownKeys(value: Record<string, unknown>, allowed: string[]): boolean { return Object.keys(value).some(key => !allowed.includes(key)); }
function isRecord(value: unknown): value is Record<string, any> { return !!value && typeof value === 'object' && !Array.isArray(value); }
