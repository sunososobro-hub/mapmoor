// Temporary (#141): runs the probe where the source can be reached. Goes before the merge.
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('probe of the forest type map', {skip: !process.env.GITHUB_ACTIONS}, () => {
	const {stdout, stderr} = spawnSync('python3', ['tools/map/foresttypes_probe.py'], {encoding: 'utf8', timeout: 600000});
	console.log(stdout, stderr);
});
