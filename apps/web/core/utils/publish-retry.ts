import { isRevertedUserOperationError } from '@geogenesis/auth/account';

import { Duration, Schedule } from 'effect';

// Stops on a reverted UserOperation: resending the same calldata reverts again.
export function publishRetrySchedule(maxDuration: Duration.DurationInput) {
  return Schedule.exponential('100 millis').pipe(
    Schedule.jittered,
    Schedule.compose(Schedule.elapsed),
    Schedule.whileOutput(Duration.lessThanOrEqualTo(Duration.decode(maxDuration))),
    Schedule.whileInput((error: unknown) => !isRevertedUserOperationError(error))
  );
}
