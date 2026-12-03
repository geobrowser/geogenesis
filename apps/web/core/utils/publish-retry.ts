import { isRevertedUserOperationError } from '@geogenesis/auth/account';

import { Duration, Schedule } from 'effect';

// A reverted UserOperation short-circuits the schedule: it was included and had
// no effect, so re-sending the identical calldata reverts identically and only
// burns more sponsored operations.
export function publishRetrySchedule(maxDuration: Duration.DurationInput) {
  return Schedule.exponential('100 millis').pipe(
    Schedule.jittered,
    Schedule.compose(Schedule.elapsed),
    Schedule.whileOutput(Duration.lessThanOrEqualTo(Duration.decode(maxDuration))),
    Schedule.whileInput((error: unknown) => !isRevertedUserOperationError(error))
  );
}
