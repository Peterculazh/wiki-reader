import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsString,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
  ValidationTypes,
  registerDecorator,
  validateSync,
  type ValidationArguments,
  type ValidationError,
  type ValidationOptions,
} from 'class-validator';
import { Type, plainToInstance } from 'class-transformer';
import type { DigestCategory, DigestItem } from '@app/contracts';

type Verdict = NonNullable<DigestItem['verdict']>;
type TopAuthor = NonNullable<DigestItem['topAuthors']>[number];

// Records keyed by the contract's unions: adding or removing a value there
// fails to compile here until this list matches it
const DIGEST_CATEGORIES = Object.keys({
  news_or_event: true,
  edit_war: true,
  vandalism_reverted: true,
  single_author: true,
  bots: true,
  unclear: true,
  no_unusual_activity: true,
} satisfies Record<DigestCategory, true>);

const CONFIDENCES = Object.keys({
  low: true,
  medium: true,
  high: true,
} satisfies Record<Verdict['confidence'], true>);

const isPresent = (field: string) => (o: Record<string, unknown>) =>
  o[field] !== undefined;

class VerdictDTO implements Verdict {
  @IsIn(DIGEST_CATEGORIES)
  category: DigestCategory;

  @IsIn(CONFIDENCES)
  confidence: Verdict['confidence'];

  @IsString()
  summary: string;

  @IsArray()
  @IsString({ each: true })
  evidence: string[];
}

class TopAuthorDTO implements TopAuthor {
  @IsString()
  author: string;

  @IsInt()
  @Min(0)
  edits: number;

  @IsNumber()
  @Min(0)
  @Max(1)
  share: number;

  @IsNumber()
  bytesDelta: number;

  @IsBoolean()
  bot: boolean;
}

// Optional fields are checked whenever they are sent, null included: the
// contract has them optional, not nullable
class DigestItemDTO implements DigestItem {
  @IsString()
  @IsNotEmpty()
  wiki: string;

  @IsString()
  @IsNotEmpty()
  title: string;

  @IsInt()
  @Min(0)
  edits: number;

  @IsInt()
  @Min(0)
  authors: number;

  @ValidateIf(isPresent('verdict'))
  @IsObject()
  @ValidateNested()
  @Type(() => VerdictDTO)
  verdict?: VerdictDTO;

  @ValidateIf(isPresent('error'))
  @IsString()
  @IsNotEmpty()
  error?: string;

  @ValidateIf(isPresent('topAuthors'))
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TopAuthorDTO)
  topAuthors?: TopAuthorDTO[];
}

// `implements` doesn't catch a new optional field in the contract: this does
type AssertNone<T extends never> = T;
type _AllFieldsChecked = AssertNone<
  | Exclude<keyof DigestItem, keyof DigestItemDTO>
  | Exclude<keyof Verdict, keyof VerdictDTO>
  | Exclude<keyof TopAuthor, keyof TopAuthorDTO>
>;

export type DigestItemError = {
  /** Dotted path inside the item, '' for the item itself */
  path: string;
  message: string;
};

function flatten(errors: ValidationError[], parent = ''): DigestItemError[] {
  return errors.flatMap((error) => {
    const path = parent ? `${parent}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map((message) => ({
      path,
      message,
    }));
    return [...own, ...flatten(error.children ?? [], path)];
  });
}

/**
 * What's wrong with one digest item against the DigestItem contract. Extra
 * fields at the item's top level are allowed and kept; inside verdict and
 * topAuthors they are errors.
 */
export function digestItemErrors(item: unknown): DigestItemError[] {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return [{ path: '', message: 'must be an object' }];
  }

  const { verdict, error } = item as Record<string, unknown>;
  const errors: DigestItemError[] = [];
  if ((verdict === undefined) === (error === undefined)) {
    errors.push({
      path: '',
      message: 'must have exactly one of verdict or error',
    });
  }

  // Validates a copy: the caller keeps the item as sent, extra fields included
  const validation = validateSync(plainToInstance(DigestItemDTO, item), {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
  }).filter(
    // Unknown fields at the top level are reported here, the nested ones
    // in children: drop only the top-level ones
    (e) => !(e.constraints && ValidationTypes.WHITELIST in e.constraints),
  );

  return [...errors, ...flatten(validation)];
}

/**
 * Every element of the array is a DigestItem. A value that isn't an array
 * passes here and is left to @IsArray.
 */
export function IsDigestItems(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isDigestItems',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) =>
          !Array.isArray(value) ||
          value.every((item) => digestItemErrors(item).length === 0),
        defaultMessage: (args?: ValidationArguments) => {
          const value: unknown = args?.value;
          if (!Array.isArray(value)) return '';
          return value
            .flatMap((item, i) =>
              digestItemErrors(item).map(({ path, message }) =>
                path
                  ? `${propertyName}[${i}].${path}: ${message}`
                  : `${propertyName}[${i}]: ${message}`,
              ),
            )
            .join('; ');
        },
      },
    });
}
