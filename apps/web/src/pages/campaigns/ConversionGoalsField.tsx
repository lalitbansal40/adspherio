import { Link } from 'react-router';

import { MultiSelect } from '@/components/ui/combobox';
import { Skeleton } from '@/components/ui/feedback';
import { Label } from '@/components/ui/label';
import { goalOptions, useConversionGoals } from '@/lib/conversions';

/** CNV-04: "Conversion goals to report on" in the campaign wizard and the campaign page. */
export function ConversionGoalsField({
  value,
  onChange,
  id = 'campaign-conversion-goals',
}: {
  value: string[];
  onChange: (value: string[]) => void;
  id?: string;
}) {
  const goals = useConversionGoals();
  const options = goalOptions(goals.data ?? [], value);
  const none = goals.isSuccess && options.length === 0;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        Conversion goals to report on
        <span className="ml-1 font-normal text-muted-foreground">(optional)</span>
      </Label>
      {goals.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <MultiSelect
          id={id}
          options={options}
          value={value}
          onChange={onChange}
          max={20}
          disabled={none}
          placeholder={none ? 'No goals yet' : 'No goals'}
        />
      )}
      <p className="text-xs text-muted-foreground">
        {none ? (
          <>
            You have no conversion goals yet.{' '}
            <Link to="/advertiser/conversions" className="font-medium text-brand-blue underline">
              Set one up on the Conversions page
            </Link>
            .
          </>
        ) : (
          <>
            Reports for this campaign show these conversions.{' '}
            <Link to="/advertiser/conversions" className="font-medium text-brand-blue underline">
              Manage goals
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

/** Goal names for the campaign summary. */
export function ConversionGoalNames({ ids }: { ids: readonly string[] }) {
  const goals = useConversionGoals(ids.length > 0);
  if (!ids.length) return <>None</>;
  if (!goals.data) return <>…</>;
  const names = ids.map((id) => goals.data.find((goal) => goal.id === id)?.name ?? 'Deleted goal');
  return <>{names.join(', ')}</>;
}
