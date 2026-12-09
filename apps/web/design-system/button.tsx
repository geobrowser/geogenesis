'use client';

import * as React from 'react';
import { forwardRef } from 'react';

import { cva } from 'class-variance-authority';

import { ZERO_WIDTH_SPACE } from '~/core/constants';

export type ButtonVariant =
  'primary' | 'secondary' | 'tertiary' | 'ghost' | 'transparent' | 'done' | 'success' | 'error';

type ButtonProps = React.ComponentPropsWithoutRef<'button'> & {
  variant?: ButtonVariant;
  icon?: React.ReactNode;
  small?: boolean;
};

/** The pill's shape and type, shared by both of its colourings below. */
const PILL_BUTTON_SHAPE =
  'h-7 shrink-0 !gap-0 !rounded-full !px-2.5 !py-0 !text-[16px] !leading-[13px] font-normal tracking-[-0.35px] whitespace-nowrap !shadow-none';

export const DARK_BUTTON_FOCUS_CLASS_NAME =
  'focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-solid focus-visible:!outline-(--focus-ring-color,var(--color-text))';

/**
 * The black pill: the navbar's Log in button.
 * Layered over the `primary` variant, whose colours it overrides.
 */
export const PILL_BUTTON_CLASS_NAME = `${PILL_BUTTON_SHAPE} !border-transparent !bg-[#151515] !text-white hover:!bg-[#151515] ${DARK_BUTTON_FOCUS_CLASS_NAME}`;

/**
 * The same pill in the `secondary` variant's colours — white, a grey outline that
 * darkens on hover. Layered over `secondary`, which supplies those colours.
 */
export const PILL_BUTTON_SECONDARY_CLASS_NAME = PILL_BUTTON_SHAPE;

/**
 * The debate feed phone bar's smaller pills (GEO-3415): Log in and Debate. The pill draws at 22px, but
 * the `<button>` around it is a full 44px target, so the smaller look costs no tap area. Callers add
 * the target's horizontal padding (it sets the gap to the next control), and the pill's own padding
 * and colours.
 */
export const COMPACT_PILL_TARGET_CLASS_NAME =
  'group flex h-11 min-w-11 shrink-0 items-center justify-center focus-visible:outline-none';
export const COMPACT_PILL_CLASS_NAME =
  'flex h-[22px] items-center gap-[5px] rounded-full text-[13px] leading-none tracking-[-0.2px] whitespace-nowrap transition-colors duration-200 group-focus-visible:ring-2 group-focus-visible:ring-text group-focus-visible:ring-offset-2';

/**
 * A modal's full-width action: the debate request modal's Accept, and every step of onboarding.
 * Plain `<button>` classes rather than a `Button` variant, whose base shape (square corners, padding,
 * shadow) these would have to fight.
 *
 * 28px on desktop, 44px on phones (`md:` is max-width here), the smallest comfortable touch target.
 */
export const DIALOG_ACTION_BUTTON_CLASS_NAME =
  'flex h-7 md:h-11 w-full items-center justify-center rounded-full bg-text px-4 text-metadata text-white transition-colors hover:bg-text/90 disabled:opacity-50';

/** The outlined counterpart to `DIALOG_ACTION_BUTTON_CLASS_NAME`: Decline, Not now, Skip. */
export const DIALOG_SECONDARY_ACTION_BUTTON_CLASS_NAME =
  'flex h-7 md:h-11 w-full items-center justify-center rounded-full border border-grey-02 bg-white px-4 text-metadata text-text transition-colors hover:bg-grey-01 disabled:opacity-50';

/**
 * The button's classes on their own, for a link that should look like one. A
 * `<Button>` inside a `<Link>` nests two interactive elements.
 */
export const buttonClassNames = (className = '') =>
  cva(
    `relative inline-flex items-center justify-center rounded border font-medium tracking-[-0.17px] shadow-light transition duration-200 ease-in-out focus:outline-hidden ${className}`,
    {
      variants: {
        variant: {
          primary:
            'border-transparent bg-ctaPrimary text-white hover:bg-ctaHover focus-visible:border-ctaHover focus-visible:shadow-inner-ctaHover',
          secondary:
            'border-grey-02 bg-white text-text shadow-button hover:border-text hover:bg-bg hover:text-text! focus-visible:border-text focus-visible:shadow-inner-text',
          tertiary: 'border-white bg-text text-white shadow-none',
          ghost:
            'border-transparent bg-white text-grey-04! shadow-none hover:border-text hover:bg-bg hover:text-text! hover:shadow-button focus-visible:border-text focus-visible:shadow-inner-text',
          transparent:
            'border-text bg-transparent text-text! shadow-none hover:border-text hover:text-text! focus-visible:border-text focus-visible:shadow-inner-text',
          success: 'border-white bg-green text-white shadow-none transition-colors duration-150 hover:bg-green/80',
          error: 'border-white bg-red-01 text-white shadow-none transition-colors duration-150 hover:bg-red-01/80',
          done: 'border-green bg-green text-text transition-colors duration-150 hover:bg-green/80',
          // using a variant for disabled to overwrite the background/text styles
          disabled: 'border-transparent bg-divider text-grey-03 hover:bg-divider',
        },
        small: {
          false: 'gap-2 px-3 py-2 text-button text-[1.0625rem] leading-4.5',
          true: 'h-6 gap-1.5 px-1.5 text-metadata! leading-none',
        },
        disabled: {
          true: 'cursor-pointer',
          false: 'cursor-pointer',
        },
      },

      defaultVariants: {
        variant: 'primary',
        small: false,
        disabled: false,
      },
    }
  );

/**
 * `type="button"` by default, ahead of the spread so a caller can still ask for
 * `submit`.
 *
 * HTML defaults a bare button to `submit`, so every one of these inside a form
 * was a submit control: the profile modal's Back, its remove-row and add-skill
 * buttons, and `app/tools`' copy button, none of which meant to submit anything.
 * No form in the app relied on the old default — the one submit that exists says
 * so explicitly.
 */
export const Button = forwardRef(function Button(
  { variant = 'primary', icon, small = false, className = '', disabled = false, children, ...rest }: ButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>
) {
  return (
    <button
      ref={ref}
      type="button"
      className={buttonClassNames(className)({ variant: !disabled ? variant : 'disabled', disabled, small })}
      disabled={disabled}
      {...rest}
    >
      {icon ?? null}
      {children ?? ZERO_WIDTH_SPACE}
    </button>
  );
});

type SquareButtonProps = React.ComponentPropsWithoutRef<'button'> & {
  icon?: React.ReactNode;
  isActive?: boolean;
  label?: string;
};

const squareButtonClassNames = cva(
  'relative box-border flex h-6 w-6 items-center justify-center rounded border bg-white text-text transition duration-200 ease-in-out hover:border-text hover:bg-bg hover:text-text! focus:border-text focus:shadow-inner-text focus:outline-hidden',
  {
    variants: {
      isActive: {
        true: 'border-text bg-bg! text-text!',
        false: 'border-grey-02',
      },
      disabled: {
        true: 'cursor-pointer',
        false: 'cursor-pointer border-divider hover:border-divider! hover:bg-divider!',
      },
    },
    defaultVariants: {
      disabled: false,
      isActive: false,
    },
  }
);

export const SquareButton = forwardRef(function SquareButton(
  { icon, isActive = false, className = '', style = {}, disabled = false, children, ...rest }: SquareButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>
) {
  return (
    <button
      ref={ref}
      type="button"
      className={squareButtonClassNames({ className, isActive, disabled })}
      style={{ fontFeatureSettings: '"tnum" 1', ...style }}
      // `disabled` was destructured for the styling and never reached the
      // element, so the button looked disabled and stayed clickable. Both
      // existing callers passing it — a remove button with no image, a menu
      // trigger mid-request — meant it to block the click.
      disabled={disabled}
      {...rest}
    >
      {icon ? icon : <>{children}</>}
    </button>
  );
});

type IconButtonProps = React.ComponentPropsWithoutRef<'button'> & {
  icon: React.ReactNode;
};

const iconButtonClassNames = cva('cursor-pointer border-none bg-white text-grey-04', {
  variants: {
    disabled: {
      true: 'cursor-pointer',
    },
  },
  defaultVariants: {
    disabled: false,
  },
});

export const IconButton = forwardRef(function IconButton(
  { icon, disabled = false, ...rest }: IconButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>
) {
  return (
    // `disabled` drives the styling and the element alike. Destructured for the
    // first and never handed to the second, the button looked disabled and stayed
    // clickable — `table-block.tsx` passes it on a control mid-request.
    <button ref={ref} type="button" disabled={disabled} className={iconButtonClassNames({ disabled })} {...rest}>
      {icon}
    </button>
  );
});

type SmallButtonProps = Omit<ButtonProps, 'small'>;

export const SmallButton = forwardRef(function SmallButton(
  { variant = 'secondary', ...rest }: SmallButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>
) {
  return <Button ref={ref} variant={variant} small={true} {...rest} />;
});

const defaultClassNameAddTypeButton =
  'flex h-6 items-center gap-[6px] rounded border border-dashed border-grey-02 px-[7px] text-[1rem] font-normal text-grey-04 box-border';

export const AddTypeButton = forwardRef(function AddTypeButton(
  { icon, className = defaultClassNameAddTypeButton, style = {}, label, ...rest }: SquareButtonProps,
  ref: React.ForwardedRef<HTMLButtonElement>
) {
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      style={{ fontFeatureSettings: '"tnum" 1', ...style }}
      {...rest}
    >
      {icon}
      {label}
    </button>
  );
});
