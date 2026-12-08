import unittest
from common import decode_plan,validate_plan
from make_dataset import generate

class DatasetTests(unittest.TestCase):
    def test_dataset_valid_and_splits_disjoint(self):
        train,held=generate('train'),generate('eval')
        for row in train+held:validate_plan(row['output'])
        self.assertFalse({row['input'] for row in train}&{row['input'] for row in held})
    def test_bad_outputs_rejected(self):
        for text in ['not JSON','{"message":"ok","commands":["confirmer"]}','{"message":"ok","commands":["DROP TABLE employees"]}']:
            with self.assertRaises(ValueError):decode_plan(text)
    def test_no_action_requires_clarification(self):
        for row in generate('train'):
            if not row['output']['commands']:self.assertTrue(row['output']['message'])

if __name__=='__main__':unittest.main()
