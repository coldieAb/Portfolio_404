/** Keeps the coloured part of a slider's track in step with its value. */
export function range(input: HTMLInputElement, onInput: (v: number) => void) {
  const set = () => {
    const [a, b] = [Number(input.min || 0), Number(input.max || 100)];
    input.style.setProperty('--at', `${((input.valueAsNumber - a) / (b - a)) * 100}%`);
  };
  set();
  input.addEventListener('input', () => {
    set();
    onInput(input.valueAsNumber);
  });
  return {
    get value() {
      return input.valueAsNumber;
    },
    set value(v: number) {
      input.value = String(v);
      set();
    },
  };
}
