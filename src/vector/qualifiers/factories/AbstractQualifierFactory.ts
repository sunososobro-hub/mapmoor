import {Qualifier} from '../Qualifier.ts';

export default abstract class AbstractQualifierFactory<T, K> {
	public abstract fromTags(tags: K): Qualifier<T>[];
}