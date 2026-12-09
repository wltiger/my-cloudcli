import React from 'react';

/**
 * Fork-owned: the "Other" field for a Codex question marked `isSecret`
 * (a password or a key). Single-line and masked; Enter or Ctrl/Cmd+Enter
 * advances or submits, and keys never reach the panel's shortcuts.
 */
export const AskQuestionSecretField: React.FC<{
  indent: boolean;
  value: string;
  placeholder: string;
  className: string;
  onChange: (value: string) => void;
  onAdvance: () => void;
}> = ({ indent, value, placeholder, className, onChange, onAdvance }) => (
  <div className={indent ? 'pl-[30px] pr-0.5' : undefined}>
    <input
      type="password"
      autoComplete="off"
      autoFocus
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onAdvance();
        }
        e.stopPropagation();
      }}
      placeholder={placeholder}
      aria-label={placeholder}
      className={`block w-full rounded-lg border-0 bg-gray-50 px-3 py-1.5 ${className} text-gray-900 outline-none ring-1 ring-gray-200 transition-shadow duration-200 placeholder:text-gray-400 focus:ring-2 focus:ring-blue-400 dark:bg-gray-900/60 dark:text-gray-100 dark:ring-gray-700 dark:placeholder:text-gray-600 dark:focus:ring-blue-500`}
    />
  </div>
);
