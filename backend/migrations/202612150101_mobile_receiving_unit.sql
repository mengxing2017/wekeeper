CREATE UNIQUE INDEX channel_receiving_one_mobile_per_unit
    ON channel_receiving_configurations (business_unit_id) WHERE channel = 'mobile';
