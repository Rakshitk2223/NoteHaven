import { describe, expect, it } from 'vitest';
import { cookSteps } from '../cook-steps';

describe('cookSteps', () => {
  it('drops typed numbers that repeat the count', () => {
    expect(cookSteps(['1 Preheat the oven', '2. Add the sugar', '3) Stir', 'Step 4: Bake'])).toEqual([
      'Preheat the oven', 'Add the sugar', 'Stir', 'Bake',
    ]);
  });

  it('treats a marker on its own line as a heading', () => {
    expect(cookSteps(['STEP 1', 'Preheat the oven', 'STEP 2', 'Mix'])).toEqual(['Preheat the oven', 'Mix']);
  });

  it('leaves unnumbered recipes alone, numbers in the text included', () => {
    const lines = ['Combine the marinade', '10 minutes later, stir', '2 eggs go in last'];
    expect(cookSteps(lines)).toEqual(lines);
  });

  it('keeps a number that is not the step count, and decimals', () => {
    expect(cookSteps(['1 Preheat', '10 minutes later, stir', '1.5 cups of flour'])).toEqual([
      'Preheat', '10 minutes later, stir', '1.5 cups of flour',
    ]);
  });

  it('handles an empty recipe', () => {
    expect(cookSteps([])).toEqual([]);
  });
});
