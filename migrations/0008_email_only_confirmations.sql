-- Confirmations go by email only. Remove the markers for text confirmations that were
-- queued and will never be sent.
DELETE FROM `notifications` WHERE `channel` = 'sms';
