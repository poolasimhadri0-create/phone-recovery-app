import { useId } from 'react';
import './components.css';

export function TextInput({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  error,
  hint,
  prefix,
  suffix,
  required = false,
  disabled = false,
  autoComplete,
  inputMode,
  maxLength,
  id: providedId,
  name,
}) {
  const autoId = useId();
  const id = providedId || autoId;
  const errorId = `${id}-error`;

  return (
    <div className="umrn-field">
      {label && (
        <label htmlFor={id} className="umrn-field__label">
          {label}
          {required ? ' *' : ''}
        </label>
      )}
      <div className={`umrn-field__control ${error ? 'umrn-field__control--error' : ''}`}>
        {prefix}
        <input
          id={id}
          name={name}
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          autoComplete={autoComplete}
          inputMode={inputMode}
          maxLength={maxLength}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="umrn-field__input"
        />
        {suffix}
      </div>
      {error ? (
        <span id={errorId} role="alert" className="umrn-field__error">
          {error}
        </span>
      ) : hint ? (
        <span className="umrn-field__hint">{hint}</span>
      ) : null}
    </div>
  );
}
