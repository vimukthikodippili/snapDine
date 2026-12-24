import { AssignmentService } from './assignment.service';

const at = (minute: number) => new Date(Date.UTC(2026, 9, 20, 18, minute));
const c = (userId: string, load: number, minute: number) => ({
  userId,
  name: userId,
  load,
  startedAt: at(minute),
});

describe('AssignmentService.pick', () => {
  it('chooses the waiter with the fewest seated tables', () => {
    expect(
      AssignmentService.pick([c('a', 3, 0), c('b', 1, 5), c('c', 2, 1)])
        ?.userId,
    ).toBe('b');
  });

  it('breaks ties by who clocked in first, then by id (deterministic)', () => {
    expect(AssignmentService.pick([c('b', 1, 9), c('a', 1, 3)])?.userId).toBe(
      'a',
    );
    expect(AssignmentService.pick([c('z', 0, 1), c('y', 0, 1)])?.userId).toBe(
      'y',
    );
  });

  it('can exclude the waiter who is leaving', () => {
    expect(
      AssignmentService.pick([c('a', 0, 0), c('b', 5, 0)], 'a')?.userId,
    ).toBe('b');
  });

  it('returns null when nobody is on shift', () => {
    expect(AssignmentService.pick([])).toBeNull();
    expect(AssignmentService.pick([c('a', 0, 0)], 'a')).toBeNull();
  });
});
