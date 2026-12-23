import { ArrowRight } from 'lucide-react';

interface GymBillingOptionsProps {
  onSubscribe(): void;
  onOneMonth(): void;
  subscribeDisabled?: boolean;
  oneMonthDisabled?: boolean;
  subscribeLabel?: string;
  oneMonthLabel?: string;
}

export function GymBillingOptions({ onSubscribe, onOneMonth, subscribeDisabled, oneMonthDisabled, subscribeLabel = 'Subscribe ₹149/month', oneMonthLabel = 'Pay for one month ₹149' }: GymBillingOptionsProps) {
  return <div className="gym-payment-options" aria-label="Gym payment options">
    <div className="gym-payment-choice">
      <div className="gym-payment-copy"><strong>{subscribeLabel}</strong><small>Renews monthly until you cancel.</small></div>
      <button type="button" className="gym-primary-btn" onClick={onSubscribe} disabled={subscribeDisabled}>Subscribe <ArrowRight size={17}/></button>
    </div>
    <div className="gym-payment-choice">
      <div className="gym-payment-copy"><strong>{oneMonthLabel}</strong><small>One payment. Access for 30 days, with no auto-renewal.</small></div>
      <button type="button" className="gym-secondary-btn" onClick={onOneMonth} disabled={oneMonthDisabled}>Pay once</button>
    </div>
  </div>;
}
