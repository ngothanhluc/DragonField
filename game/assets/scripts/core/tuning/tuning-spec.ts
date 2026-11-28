/**
 * Declarative field spec for one tuning block.
 *
 * A block used to be written four times — an interface, a field list, a zero factory and a
 * parser — so the copies could drift apart. One spec object now derives all four. Each field
 * kind is a descriptor here instead of another hand-written block, so a block with nested
 * blocks, per-stack tables, keyed records or cross-field rules still has a single source.
 */

/** Problem sink, so this module does not depend on the schema's `ProblemList`. */
export interface ProblemSink {
  add(path: string, message: string): void;
}

export interface NumberFieldOptions {
  readonly integer?: boolean;
  readonly positive?: boolean;
  /** Inclusive lower bound, reported as `must be >= N, got X`. */
  readonly min?: number;
  /** Inclusive upper bound above the implied 0, reported as `must be within 0..N, got X`. */
  readonly max?: number;
  /** Inclusive upper bound with its own message: `must be <= N, got X`. */
  readonly atMost?: number;
}

export interface NumberField {
  readonly kind: 'number';
  readonly integer: boolean;
  readonly positive: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly atMost?: number;
}

/** A number the JSON may omit; the key is absent from the result when it is omitted. */
export interface OptionalNumberField extends Omit<NumberField, 'kind'> {
  readonly kind: 'optionalNumber';
}

export interface RatioFieldOptions {
  /** Also require a value above 0 (`must be > 0, got 0`). */
  readonly positive?: boolean;
}

/** A `0..1` ratio: a value above 1 is reported, then clamped. */
export interface RatioField {
  readonly kind: 'ratio';
  readonly positive: boolean;
}

/** A signed integer within `[min, max]` (negative values are allowed). */
export interface SignedIntegerField {
  readonly kind: 'signedInteger';
  readonly min: number;
  readonly max: number;
}

export interface BooleanField {
  readonly kind: 'boolean';
}

export interface NumberTableFieldOptions {
  readonly length?: number;
  readonly positive?: boolean;
  readonly integer?: boolean;
  readonly max?: number;
}

/** An array of numbers with an exact length, one entry per skill stack. */
export interface NumberTableField {
  readonly kind: 'table';
  readonly length?: number;
  readonly positive: boolean;
  readonly integer: boolean;
  readonly max?: number;
}

/** A non-empty list of finite positive numbers; its length is the stack count. */
export interface NumberListField {
  readonly kind: 'list';
}

/** An exact-length array of numbers described as one entry per chapter (or similar). */
export interface FixedTableField {
  readonly kind: 'fixedTable';
  readonly length: number;
  /** Noun for the array: `numbers` or `positive integers`. */
  readonly elementLabel: string;
  /** What one entry stands for, e.g. `one factor per chapter`. */
  readonly entryLabel: string;
  /** Validate each entry as a positive integer instead of a positive number. */
  readonly positiveInteger: boolean;
}

export interface FixedTableFieldOptions {
  readonly length: number;
  readonly elementLabel: string;
  readonly entryLabel: string;
  readonly positiveInteger?: boolean;
}

/** A record with one number per fixed id (`xp.roles`). */
export interface KeyedNumberField<K extends string = string> {
  readonly kind: 'keyedNumber';
  readonly keys: readonly K[];
  readonly integer: boolean;
  readonly positive: boolean;
}

/** A record with one block per fixed id (`enemies.roles`). */
export interface KeyedBlockField<
  S extends BlockSpec = BlockSpec,
  K extends string = string,
> {
  readonly kind: 'keyedBlock';
  readonly spec: S;
  readonly keys: readonly K[];
  // Method syntax keeps the check bivariant, so a descriptor with a concrete spec stays
  // assignable to the generic `FieldDescriptor` union.
  check?(block: InferBlock<S>, path: string, problems: ProblemSink): void;
}

/** An exact-length array of blocks (`waves.chapterTotals`). */
export interface BlockListField<S extends BlockSpec = BlockSpec> {
  readonly kind: 'blockList';
  readonly spec: S;
  readonly length: number;
  /** What one entry stands for, e.g. `one per chapter`. */
  readonly entryLabel: string;
  check?(block: InferBlock<S>, path: string, problems: ProblemSink): void;
}

/** A spec nested inside another block, with an optional cross-field check. */
export interface BlockField<S extends BlockSpec = BlockSpec> {
  readonly kind: 'block';
  readonly spec: S;
  // Method syntax keeps the check bivariant, so a block descriptor with a concrete spec
  // stays assignable to the generic `FieldDescriptor` union.
  check?(block: InferBlock<S>, path: string, problems: ProblemSink): void;
}

export type BlockCheck<S extends BlockSpec> = (
  block: InferBlock<S>,
  path: string,
  problems: ProblemSink,
) => void;

export type FieldDescriptor =
  | NumberField
  | OptionalNumberField
  | RatioField
  | SignedIntegerField
  | BooleanField
  | NumberTableField
  | NumberListField
  | FixedTableField
  | KeyedNumberField
  | KeyedBlockField
  | BlockListField
  | BlockField;

/** One entry per field of a block: the key is the field name, the value its descriptor. */
export type BlockSpec = Record<string, FieldDescriptor>;

type IsOptionalField<D> = D extends OptionalNumberField ? true : false;

type Simplify<T> = { [K in keyof T]: T[K] };

/** Value produced for one descriptor, so nested blocks infer their own shape. */
export type FieldValue<D> = D extends OptionalNumberField
  ? number
  : D extends NumberField
    ? number
    : D extends RatioField
      ? number
      : D extends SignedIntegerField
        ? number
        : D extends BooleanField
          ? boolean
          : D extends NumberTableField | NumberListField | FixedTableField
            ? readonly number[]
            : D extends KeyedNumberField<infer K>
              ? Readonly<Record<K, number>>
              : D extends KeyedBlockField<infer N extends BlockSpec, infer K>
                ? Readonly<Record<K, InferBlock<N>>>
                : D extends BlockListField<infer N extends BlockSpec>
                  ? readonly InferBlock<N>[]
                  : D extends BlockField<infer Nested extends BlockSpec>
                    ? InferBlock<Nested>
                    : never;

/** Readonly shape of a block, inferred from its spec. Optional fields stay optional keys. */
export type InferBlock<S extends BlockSpec> = Simplify<
  {
    readonly [K in keyof S as IsOptionalField<S[K]> extends true
      ? never
      : K]: FieldValue<S[K]>;
  } & {
    readonly [K in keyof S as IsOptionalField<S[K]> extends true
      ? K
      : never]?: FieldValue<S[K]>;
  }
>;

/** Descriptor for one number field; options mean the same as in `readNumber`. */
export function numberField(options: NumberFieldOptions = {}): NumberField {
  return {
    kind: 'number',
    integer: options.integer === true,
    positive: options.positive === true,
    min: options.min,
    max: options.max,
    atMost: options.atMost,
  };
}

/** Descriptor for a number the JSON may leave out entirely. */
export function optionalNumberField(
  options: NumberFieldOptions = {},
): OptionalNumberField {
  return { ...numberField(options), kind: 'optionalNumber' };
}

/** Descriptor for a `0..1` ratio field. */
export function ratioField(options: RatioFieldOptions = {}): RatioField {
  return { kind: 'ratio', positive: options.positive === true };
}

/** Descriptor for a signed integer field within `[min, max]`. */
export function signedIntegerField(options: {
  readonly min: number;
  readonly max: number;
}): SignedIntegerField {
  return { kind: 'signedInteger', min: options.min, max: options.max };
}

/** Descriptor for a boolean field. */
export function booleanField(): BooleanField {
  return { kind: 'boolean' };
}

/** Descriptor for an exact-length array of numbers (one entry per stack). */
export function numberTableField(
  options: NumberTableFieldOptions = {},
): NumberTableField {
  return {
    kind: 'table',
    length: options.length,
    positive: options.positive === true,
    integer: options.integer === true,
    max: options.max,
  };
}

/** Descriptor for a non-empty list of positive numbers (any stack count). */
export function numberListField(): NumberListField {
  return { kind: 'list' };
}

/** Descriptor for an exact-length array described as one entry per chapter. */
export function fixedTableField(
  options: FixedTableFieldOptions,
): FixedTableField {
  return {
    kind: 'fixedTable',
    length: options.length,
    elementLabel: options.elementLabel,
    entryLabel: options.entryLabel,
    positiveInteger: options.positiveInteger === true,
  };
}

/** Descriptor for a record with one number per fixed id. */
export function keyedNumberField<K extends string>(
  keys: readonly K[],
  options: { readonly integer?: boolean; readonly positive?: boolean } = {},
): KeyedNumberField<K> {
  return {
    kind: 'keyedNumber',
    keys,
    integer: options.integer === true,
    positive: options.positive === true,
  };
}

/** Descriptor for a record with one block per fixed id. */
export function keyedBlockField<S extends BlockSpec, K extends string>(
  spec: S,
  keys: readonly K[],
  check?: BlockCheck<S>,
): KeyedBlockField<S, K> {
  return { kind: 'keyedBlock', spec, keys, check };
}

/** Descriptor for an exact-length array of blocks; `check` sees each parsed entry. */
export function blockListField<S extends BlockSpec>(
  spec: S,
  options: { readonly length: number; readonly entryLabel: string },
  check?: BlockCheck<S>,
): BlockListField<S> {
  return {
    kind: 'blockList',
    spec,
    length: options.length,
    entryLabel: options.entryLabel,
    check,
  };
}

/** Descriptor for a nested block; `check` sees the parsed block for cross-field rules. */
export function blockField<S extends BlockSpec>(
  spec: S,
  check?: BlockCheck<S>,
): BlockField<S> {
  return { kind: 'block', spec, check };
}

/** Field names in declaration order. */
export function blockFields<S extends BlockSpec>(
  spec: S,
): Array<keyof S & string> {
  return Object.keys(spec) as Array<keyof S & string>;
}

/** Field names the JSON must declare (optional fields are excluded from the error list). */
export function requiredFields<S extends BlockSpec>(spec: S): string[] {
  return blockFields(spec).filter(
    (field) => spec[field]?.kind !== 'optionalNumber',
  );
}

/** Safe value used when the block is missing or invalid (the parser throws anyway). */
export function zeroBlock<S extends BlockSpec>(spec: S): InferBlock<S> {
  const zero: Record<string, unknown> = {};
  for (const field of blockFields(spec)) {
    zero[field] = zeroField(spec[field] as FieldDescriptor);
  }
  return zero as InferBlock<S>;
}

function zeroField(descriptor: FieldDescriptor): unknown {
  switch (descriptor.kind) {
    case 'number':
    case 'optionalNumber':
    case 'ratio':
    case 'signedInteger':
      return 0;
    case 'boolean':
      return false;
    case 'table':
    case 'list':
    case 'fixedTable':
    case 'blockList':
      return [];
    case 'keyedNumber':
      return Object.fromEntries(descriptor.keys.map((key) => [key, 0]));
    case 'keyedBlock':
      return Object.fromEntries(
        descriptor.keys.map((key) => [key, zeroBlock(descriptor.spec)]),
      );
    case 'block':
      return zeroBlock(descriptor.spec);
  }
}

/** Read one block with the shared object rules: report every problem, then build the block
 * from exactly the declared fields so unknown keys never reach the result. */
export function parseBlock<S extends BlockSpec>(
  spec: S,
  parent: Record<string, unknown>,
  key: string,
  parentPath: string,
  problems: ProblemSink,
  check?: BlockCheck<S>,
): InferBlock<S> {
  const source = readObject(
    parent,
    key,
    parentPath,
    problems,
    requiredFields(spec),
  );
  if (source === undefined) return zeroBlock(spec);

  const blockPath = joinPath(parentPath, key);
  const block = readFields(spec, source, blockPath, problems);
  if (check !== undefined) check(block, blockPath, problems);
  return block;
}

/** Read one block from a value that is already known to be an object. */
export function parseObject<S extends BlockSpec>(
  spec: S,
  source: Record<string, unknown>,
  path: string,
  problems: ProblemSink,
  check?: BlockCheck<S>,
): InferBlock<S> {
  const block = readFields(spec, source, path, problems);
  if (check !== undefined) check(block, path, problems);
  return block;
}

/**
 * Read a record keyed by fixed ids, each entry one block (for `characters`, `enemies.roles`).
 * A missing record reports once at the record path, like any other block.
 */
export function parseKeyedRecord<S extends BlockSpec, K extends string>(
  spec: S,
  keys: readonly K[],
  parent: Record<string, unknown>,
  key: string,
  parentPath: string,
  problems: ProblemSink,
  check?: BlockCheck<S>,
): Record<K, InferBlock<S>> {
  const source = readObject(parent, key, parentPath, problems, keys);
  const recordPath = joinPath(parentPath, key);
  const result = {} as Record<K, InferBlock<S>>;
  for (const id of keys) {
    result[id] =
      source === undefined
        ? zeroBlock(spec)
        : parseBlock(spec, source, id, recordPath, problems, check);
  }
  return result;
}

/** Marks an optional field the JSON left out, so it never reaches the parsed block. */
const ABSENT = Symbol('absent');

function readFields<S extends BlockSpec>(
  spec: S,
  source: Record<string, unknown>,
  path: string,
  problems: ProblemSink,
): InferBlock<S> {
  const values: Array<[string, unknown]> = [];
  for (const field of blockFields(spec)) {
    const value = readField(
      spec[field] as FieldDescriptor,
      source,
      field,
      path,
      problems,
    );
    if (value !== ABSENT) values.push([field, value]);
  }
  return Object.fromEntries(values) as InferBlock<S>;
}

function readField(
  descriptor: FieldDescriptor,
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
): unknown {
  switch (descriptor.kind) {
    case 'number':
      return readNumber(source, field, path, problems, descriptor) ?? 0;
    case 'optionalNumber':
      if (source[field] === undefined) return ABSENT;
      return readNumber(source, field, path, problems, descriptor) ?? ABSENT;
    case 'ratio':
      return readRatio(source, field, path, problems, descriptor);
    case 'signedInteger':
      return (
        readSignedInteger(
          source,
          field,
          path,
          problems,
          descriptor.min,
          descriptor.max,
        ) ?? 0
      );
    case 'boolean':
      return readBoolean(source, field, path, problems, false);
    case 'table':
      return readNumberArray(source, field, path, problems, descriptor);
    case 'list':
      return readNumberList(source, field, path, problems);
    case 'fixedTable':
      return readFixedTable(source, field, path, problems, descriptor);
    case 'keyedNumber':
      return readKeyedNumber(source, field, path, problems, descriptor);
    case 'keyedBlock':
      return parseKeyedRecord(
        descriptor.spec,
        descriptor.keys,
        source,
        field,
        path,
        problems,
        descriptor.check,
      );
    case 'blockList':
      return readBlockList(source, field, path, problems, descriptor);
    case 'block':
      return parseBlock(
        descriptor.spec,
        source,
        field,
        path,
        problems,
        descriptor.check,
      );
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function describe(value: unknown): string {
  if (value === undefined) return 'undefined (missing field?)';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

export function joinPath(prefix: string, key: string): string {
  return prefix === '' ? key : `${prefix}.${key}`;
}

/**
 * Read one number field; `options` decides the constraints. Returns `undefined` on error so
 * the caller can use a safe default (a bad config yields one clear error instead of
 * NaN leaking into combat).
 */
export function readNumber(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  options: NumberFieldOptions = {},
): number | undefined {
  const value = source[field];
  const fieldPath = joinPath(path, field);

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.add(fieldPath, `must be a finite number, got ${describe(value)}`);
    return undefined;
  }
  if (value < 0) {
    problems.add(fieldPath, `must not be negative, got ${value}`);
    return undefined;
  }
  if (options.positive === true && value === 0) {
    problems.add(fieldPath, `must be > 0, got ${value}`);
    return undefined;
  }
  if (options.integer === true && !Number.isInteger(value)) {
    problems.add(fieldPath, `must be an integer, got ${value}`);
    return undefined;
  }
  if (options.min !== undefined && value < options.min) {
    problems.add(fieldPath, `must be >= ${options.min}, got ${value}`);
    return undefined;
  }
  if (options.max !== undefined && value > options.max) {
    problems.add(fieldPath, `must be within 0..${options.max}, got ${value}`);
    return undefined;
  }
  if (options.atMost !== undefined && value > options.atMost) {
    problems.add(fieldPath, `must be <= ${options.atMost}, got ${value}`);
    return undefined;
  }
  return value;
}

/**
 * A `0..1` opacity/ratio: a value above 1 is reported and clamped (never silently > 1).
 * `positive` also rejects 0, because a zero share restores nothing.
 */
export function readRatio(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  options: RatioFieldOptions = {},
): number {
  const value = readNumber(source, field, path, problems);
  if (value === undefined) return 0;
  if (value > 1) {
    problems.add(joinPath(path, field), `must be within 0..1, got ${value}`);
    return 1;
  }
  if (options.positive === true && value === 0) {
    problems.add(joinPath(path, field), `must be > 0, got ${value}`);
  }
  return value;
}

/** Read a boolean field; missing/wrong type is reported with the expected type. */
export function readBoolean(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  fallback: boolean,
): boolean {
  const value = source[field];
  if (typeof value === 'boolean') return value;
  problems.add(joinPath(path, field), `must be a boolean, got ${describe(value)}`);
  return fallback;
}

/** Read a signed integer within `[min, max]` (signed deltas like `maxHpDelta`). */
function readSignedInteger(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  min: number,
  max: number,
): number | undefined {
  const value = source[field];
  const fieldPath = joinPath(path, field);

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.add(fieldPath, `must be a finite number, got ${describe(value)}`);
    return undefined;
  }
  if (!Number.isInteger(value)) {
    problems.add(fieldPath, `must be an integer, got ${value}`);
    return undefined;
  }
  if (value < min || value > max) {
    problems.add(fieldPath, `must be within ${min}..${max}, got ${value}`);
    return undefined;
  }
  return value;
}

/**
 * Read an array of non-negative finite numbers with an exact length (per-stack tables).
 * Returns `[]` on a shape error so callers keep a safe fallback.
 */
export function readNumberArray(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  options: NumberTableFieldOptions = {},
): readonly number[] {
  const fieldPath = joinPath(path, field);
  const value = source[field];
  if (!Array.isArray(value)) {
    problems.add(fieldPath, `must be an array of numbers, got ${describe(value)}`);
    return [];
  }
  if (options.length !== undefined && value.length !== options.length) {
    problems.add(
      fieldPath,
      `must have exactly ${options.length} elements (one per stack), got ${value.length}`,
    );
    return [];
  }
  const result: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry: unknown = value[index];
    if (typeof entry !== 'number' || !Number.isFinite(entry)) {
      problems.add(`${fieldPath}[${index}]`, `must be a finite number, got ${describe(entry)}`);
      continue;
    }
    if (entry < 0) {
      problems.add(`${fieldPath}[${index}]`, `must not be negative, got ${entry}`);
      continue;
    }
    if (options.positive === true && entry === 0) {
      problems.add(`${fieldPath}[${index}]`, `must be > 0, got ${entry}`);
      continue;
    }
    if (options.integer === true && !Number.isInteger(entry)) {
      problems.add(`${fieldPath}[${index}]`, `must be an integer, got ${entry}`);
      continue;
    }
    if (options.max !== undefined && entry > options.max) {
      problems.add(`${fieldPath}[${index}]`, `must be <= ${options.max}, got ${entry}`);
      continue;
    }
    result.push(entry);
  }
  return result;
}

/**
 * Read a non-empty array of finite, positive numbers (per-stack multipliers). The array's
 * length is the skill's stack count; the hooks clamp a stack past the end to the last entry.
 */
export function readNumberList(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
): readonly number[] {
  const fieldPath = joinPath(path, field);
  const value = source[field];
  if (!Array.isArray(value) || value.length === 0) {
    problems.add(fieldPath, `must be a non-empty array of numbers, got ${describe(value)}`);
    return [];
  }

  const result: number[] = [];
  value.forEach((entry, index) => {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0) {
      problems.add(`${fieldPath}[${index}]`, `must be a finite number > 0, got ${describe(entry)}`);
      result.push(0);
      return;
    }
    result.push(entry);
  });
  return result;
}

/**
 * Read an exact-length array of numbers that stand for one thing per chapter. The length and
 * the wording of the length error come from the descriptor, so the message still reads
 * "one factor per chapter" instead of "one per stack".
 */
function readFixedTable(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  descriptor: FixedTableField,
): readonly number[] {
  const fieldPath = joinPath(path, field);
  const value = source[field];
  if (!Array.isArray(value)) {
    problems.add(
      fieldPath,
      `must be an array of ${descriptor.length} ${descriptor.elementLabel}, got ${describe(value)}`,
    );
    return [];
  }
  if (value.length !== descriptor.length) {
    problems.add(
      fieldPath,
      `must have exactly ${descriptor.length} elements (${descriptor.entryLabel}), got ${value.length}`,
    );
  }

  const result: number[] = [];
  value.forEach((entry, index) => {
    if (descriptor.positiveInteger) {
      if (typeof entry !== 'number' || !Number.isInteger(entry) || entry <= 0) {
        problems.add(`${fieldPath}[${index}]`, `must be a positive integer, got ${describe(entry)}`);
        result.push(1);
        return;
      }
    } else if (typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0) {
      problems.add(`${fieldPath}[${index}]`, `must be a finite number > 0, got ${describe(entry)}`);
      result.push(1);
      return;
    }
    result.push(entry as number);
  });
  return result;
}

/** Read one number per fixed id; a missing id is reported like a missing field. */
function readKeyedNumber(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  descriptor: KeyedNumberField,
): Record<string, number> {
  const recordPath = joinPath(path, field);
  const record = readObject(source, field, path, problems, descriptor.keys);
  const result: Record<string, number> = {};
  for (const key of descriptor.keys) {
    result[key] =
      record === undefined
        ? 0
        : (readNumber(record, key, recordPath, problems, descriptor) ?? 0);
  }
  return result;
}

/** Read an exact-length array of blocks, validating every entry at its indexed path. */
function readBlockList(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  descriptor: BlockListField,
): readonly unknown[] {
  const fieldPath = joinPath(path, field);
  const value = source[field];
  const fields = requiredFields(descriptor.spec).join(', ');
  if (!Array.isArray(value)) {
    problems.add(
      fieldPath,
      `must be an array of ${descriptor.length} { ${fields} } objects, got ${describe(value)}`,
    );
    return [];
  }
  if (value.length !== descriptor.length) {
    problems.add(
      fieldPath,
      `must have exactly ${descriptor.length} entries (${descriptor.entryLabel}), got ${value.length}`,
    );
  }

  const result: unknown[] = [];
  value.forEach((entry, index) => {
    const entryPath = `${fieldPath}[${index}]`;
    if (!isRecord(entry)) {
      problems.add(entryPath, `must be { ${fields} }, got ${describe(entry)}`);
      result.push(zeroBlock(descriptor.spec));
      return;
    }
    result.push(
      parseObject(descriptor.spec, entry, entryPath, problems, descriptor.check),
    );
  });
  return result;
}

/** Report exactly the missing field, plus the list of expected fields. */
export function readObject(
  source: Record<string, unknown>,
  field: string,
  path: string,
  problems: ProblemSink,
  expected: readonly string[],
): Record<string, unknown> | undefined {
  const value = source[field];
  if (!isRecord(value)) {
    problems.add(
      joinPath(path, field),
      `must be an object { ${expected.join(', ')} }, got ${describe(value)}`,
    );
    return undefined;
  }

  for (const key of expected) {
    if (!(key in value))
      problems.add(joinPath(joinPath(path, field), key), 'missing field');
  }
  return value;
}
