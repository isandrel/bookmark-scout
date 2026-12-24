import { useEffect } from 'react';

/** Tells the user, once, when a provider refuses the thinking level chosen for a model. */
export function useThinkingRejectedToast(): void {
  useEffect(() => {
    // The levels refused so far; undefined until the stored services were read.
    let known: Set<string> | undefined;
    const check = ({ services }: AIServicesState) => {
      const rejected = services.flatMap((service) =>
        Object.entries(service.thinking ?? {}).flatMap(([model, { level, rejected }]) =>
          rejected ? [{ service, model, key: `${service.id} ${model} ${level}` }] : [],
        ),
      );
      const fresh = known ? rejected.filter(({ key }) => !known?.has(key)) : [];
      known = new Set(rejected.map(({ key }) => key));
      for (const { service, model } of fresh) {
        toast({
          title: t('toast_thinkingRejected'),
          description: t('toast_thinkingRejectedDescription', [service.name, model]),
        });
      }
    };
    void aiServicesStateValue.get().then(check);
    return aiServicesStateValue.watch(check);
  }, []);
}
