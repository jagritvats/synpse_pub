import React from 'react';
import { ActivitySettings } from '@/components/settings/activity-settings';

export default function ActivitiesPage() {
    return (
        <div className="space-y-6">
            <div>
                <h3 className="text-lg font-medium">Activities</h3>
                <p className="text-sm text-gray-500">
                    Create reusable activity templates and browse your activity history.
                </p>
            </div>
            <ActivitySettings />
        </div>
    );
}
